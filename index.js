const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const cors = require('cors');

const app = express();
const server = http.createServer(app);

// Socket.IO yerine ham WebSocket kullan
const wss = new WebSocket.Server({ server });

app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 3000;

// Oyun konstları
const GAME_CONFIG = {
    WORLD_WIDTH: 2000,
    WORLD_HEIGHT: 1200,
    BULLET_SPEED: 950,
    BULLET_LIFETIME: 3000, // ms
    MAX_PLAYERS: 8,
    TICK_RATE: 20, // Saniyede 20 güncelleme
    MAX_MOVE_SPEED: 400,
    MAX_JUMP_SPEED: 600
};

// Tickrate için değişkenler
const gameState = {
    players: {},
    bullets: {},
    pendingUpdates: {},
    lastTick: Date.now()
};

let bulletIdCounter = 0;

// Ana sayfa
app.get('/', (req, res) => {
    res.json({
        message: '2D Shooter Multiplayer Server',
        players: Object.keys(gameState.players).length,
        status: 'running',
        tickRate: GAME_CONFIG.TICK_RATE
    });
});

// Tick sistemi - düzenli güncelleme döngüsü
function gameLoop() {
    const now = Date.now();
    const deltaTime = now - gameState.lastTick;
    
    if (deltaTime >= (1000 / GAME_CONFIG.TICK_RATE)) {
        // Bekleyen güncellemeleri işle ve gönder
        if (Object.keys(gameState.pendingUpdates).length > 0) {
            const updatesToSend = { ...gameState.pendingUpdates };
            gameState.pendingUpdates = {};
            
            // Batch olarak gönder
            wss.clients.forEach(client => {
                if (client.readyState === WebSocket.OPEN) {
                    client.send(JSON.stringify({ 
                        event: 'batch_update', 
                        data: {
                            players: updatesToSend,
                            timestamp: now
                        }
                    }));
                }
            });
            
            console.log(`📊 Tick: ${Object.keys(updatesToSend).length} güncelleme gönderildi`);
        }
        
        gameState.lastTick = now;
    }
    
    // Bir sonraki frame için
    setTimeout(gameLoop, 16); // ~60 FPS loop
}

// Game loop'u başlat
gameLoop();

// WebSocket bağlantıları
wss.on('connection', (ws) => {
    console.log(`Oyuncu bağlandı: ${ws.id || 'unknown'}`);
    
    // Her WebSocket'e unique ID ver
    ws.id = 'player_' + Math.random().toString(36).substr(2, 9);
    
    // Mesaj gönderme helper fonksiyonu
    const sendMessage = (event, data = {}) => {
        if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ event, data }));
        }
    };
    
    // Broadcast (diğer oyunculara gönder)
    const broadcast = (event, data = {}, excludeId = null) => {
        wss.clients.forEach(client => {
            if (client.readyState === WebSocket.OPEN && client.id !== excludeId) {
                client.send(JSON.stringify({ event, data }));
            }
        });
    };

    // Mesaj dinleyici
    ws.on('message', (rawMessage) => {
        try {
            const message = JSON.parse(rawMessage.toString());
            const event = message.event;
            const data = message.data || {};
            
            console.log(`Event alındı: ${event} from ${ws.id}`);
            
            switch (event) {
                case 'player_join':
                    if (Object.keys(gameState.players).length >= GAME_CONFIG.MAX_PLAYERS) {
                        sendMessage('server_full');
                        return;
                    }

                    gameState.players[ws.id] = {
                        id: ws.id,
                        name: data.name || `Player_${ws.id.substring(0, 6)}`,
                        x: Math.random() * GAME_CONFIG.WORLD_WIDTH,
                        y: 100,
                        velocityX: 0,
                        velocityY: 0,
                        direction: 1,
                        isOnFloor: true,
                        jumpCount: 0,
                        maxJumps: 2,
                        isFlipped: false,
                        isShooting: false,
                        health: 100,
                        score: 0,
                        lastUpdate: Date.now(),
                        lastPosition: { x: 0, y: 0 }, // Delta compression için
                        needsUpdate: true
                    };

                    // Yeni oyuncuya mevcut oyuncuları gönder
                    sendMessage('current_players', gameState.players);
                    
                    // Diğer oyunculara yeni oyuncuyu bildir
                    broadcast('player_joined', gameState.players[ws.id], ws.id);
                    
                    console.log(`${gameState.players[ws.id].name} oyuna katıldı`);
                    break;

                case 'player_move':
                    if (!gameState.players[ws.id]) return;

                    const player = gameState.players[ws.id];
                    let hasChanges = false;
                    
                    // Pozisyon değişiklikleri kontrol et (compression için)
                    const oldX = player.x;
                    const oldY = player.y;
                    
                    // Güvenlik kontrolleri ve güncelleme
                    if (typeof data.x === 'number' && typeof data.y === 'number') {
                        const newX = Math.round(Math.max(0, Math.min(data.x, GAME_CONFIG.WORLD_WIDTH)));
                        const newY = Math.round(Math.max(0, Math.min(data.y, GAME_CONFIG.WORLD_HEIGHT)));
                        
                        // Önemli değişiklik var mı kontrol et (5 pixel threshold)
                        if (Math.abs(newX - oldX) > 5 || Math.abs(newY - oldY) > 5) {
                            player.x = newX;
                            player.y = newY;
                            hasChanges = true;
                        }
                    }
                    
                    if (typeof data.velocityX === 'number') {
                        const newVelX = Math.round(Math.max(-GAME_CONFIG.MAX_MOVE_SPEED, Math.min(data.velocityX, GAME_CONFIG.MAX_MOVE_SPEED)));
                        if (Math.abs(newVelX - player.velocityX) > 10) {
                            player.velocityX = newVelX;
                            hasChanges = true;
                        }
                    }
                    
                    if (typeof data.velocityY === 'number') {
                        const newVelY = Math.round(Math.max(-GAME_CONFIG.MAX_JUMP_SPEED, Math.min(data.velocityY, GAME_CONFIG.MAX_JUMP_SPEED)));
                        if (Math.abs(newVelY - player.velocityY) > 10) {
                            player.velocityY = newVelY;
                            hasChanges = true;
                        }
                    }

                    if (typeof data.direction === 'number' && data.direction !== player.direction) {
                        player.direction = data.direction;
                        hasChanges = true;
                    }

                    if (typeof data.isOnFloor === 'boolean' && data.isOnFloor !== player.isOnFloor) {
                        player.isOnFloor = data.isOnFloor;
                        hasChanges = true;
                    }

                    if (typeof data.jumpCount === 'number') {
                        const newJumpCount = Math.max(0, Math.min(data.jumpCount, 3));
                        if (newJumpCount !== player.jumpCount) {
                            player.jumpCount = newJumpCount;
                            hasChanges = true;
                        }
                    }

                    if (typeof data.isFlipped === 'boolean' && data.isFlipped !== player.isFlipped) {
                        player.isFlipped = data.isFlipped;
                        hasChanges = true;
                    }

                    if (typeof data.isShooting === 'boolean' && data.isShooting !== player.isShooting) {
                        player.isShooting = data.isShooting;
                        hasChanges = true;
                    }

                    // Sadece değişiklik varsa pending updates'e ekle
                    if (hasChanges) {
                        player.lastUpdate = Date.now();
                        gameState.pendingUpdates[ws.id] = {
                            id: ws.id,
                            x: player.x,
                            y: player.y,
                            velocityX: player.velocityX,
                            velocityY: player.velocityY,
                            direction: player.direction,
                            isOnFloor: player.isOnFloor,
                            jumpCount: player.jumpCount,
                            isFlipped: player.isFlipped,
                            isShooting: player.isShooting
                        };
                    }
                    break;

                case 'player_shoot':
                    if (!gameState.players[ws.id]) return;

                    const shooter = gameState.players[ws.id];
                    const bulletId = `bullet_${bulletIdCounter++}`;
                    
                    // Sadece başlangıç bilgilerini sakla, hareket client-side
                    const bullet = {
                        id: bulletId,
                        ownerId: ws.id,
                        ownerName: shooter.name,
                        startX: Math.round(data.x || shooter.x),
                        startY: Math.round(data.y || shooter.y),
                        direction: data.direction || shooter.direction,
                        createdAt: Date.now()
                    };

                    gameState.bullets[bulletId] = bullet;

                    // Tüm oyunculara sadece başlangıç bilgisini gönder
                    wss.clients.forEach(client => {
                        if (client.readyState === WebSocket.OPEN) {
                            client.send(JSON.stringify({ event: 'bullet_created', data: bullet }));
                        }
                    });

                    // Mermiyi belirli süre sonra temizle (server memory için)
                    setTimeout(() => {
                        if (gameState.bullets[bulletId]) {
                            delete gameState.bullets[bulletId];
                        }
                    }, GAME_CONFIG.BULLET_LIFETIME);

                    console.log(`${shooter.name} ateş etti - Client-side bullet: ${bulletId}`);
                    break;

                case 'bullet_hit':
                    if (!gameState.bullets[data.bulletId] || !gameState.players[data.targetId]) return;

                    const bulletHit = gameState.bullets[data.bulletId];
                    const target = gameState.players[data.targetId];
                    const shooterHit = gameState.players[bulletHit.ownerId];

                    // Kendi kendine vuramaz
                    if (bulletHit.ownerId === data.targetId) return;

                    // Hasar uygula
                    target.health -= 25;
                    
                    if (shooterHit) {
                        shooterHit.score += 10;
                    }

                    // Mermiyi yok et
                    delete gameState.bullets[data.bulletId];
                    wss.clients.forEach(client => {
                        if (client.readyState === WebSocket.OPEN) {
                            client.send(JSON.stringify({ event: 'bullet_destroyed', data: { id: data.bulletId } }));
                        }
                    });

                    // Hasar bilgisini gönder
                    wss.clients.forEach(client => {
                        if (client.readyState === WebSocket.OPEN) {
                            client.send(JSON.stringify({ 
                                event: 'player_hit', 
                                data: {
                                    targetId: data.targetId,
                                    shooterId: bulletHit.ownerId,
                                    damage: 25,
                                    targetHealth: target.health
                                }
                            }));
                        }
                    });

                    // Eğer öldüyse respawn
                    if (target.health <= 0) {
                        target.health = 100;
                        target.x = Math.random() * GAME_CONFIG.WORLD_WIDTH;
                        target.y = 100;
                        target.score = Math.max(0, target.score - 5);

                        if (shooterHit) {
                            shooterHit.score += 25; // Kill bonus
                        }

                        wss.clients.forEach(client => {
                            if (client.readyState === WebSocket.OPEN) {
                                client.send(JSON.stringify({ 
                                    event: 'player_died', 
                                    data: {
                                        playerId: data.targetId,
                                        killerId: bulletHit.ownerId,
                                        respawnX: target.x,
                                        respawnY: target.y
                                    }
                                }));
                            }
                        });

                        console.log(`${target.name} öldürüldü, respawn edildi`);
                    }
                    break;

                case 'ping':
                    sendMessage('pong');
                    break;

                case 'generic_data':
                    // Jump effects ve diğer generic data için
                    console.log(`Generic data alındı: ${JSON.stringify(data)} from ${ws.id}`);
                    // Tüm diğer oyunculara ilet
                    broadcast('generic_data', data, ws.id);
                    break;

                default:
                    console.log('Bilinmeyen event:', event);
            }
            
        } catch (error) {
            console.error('Mesaj parse hatası:', error);
        }
    });

    // Oyuncu ayrıldı
    ws.on('close', () => {
        if (gameState.players[ws.id]) {
            console.log(`${gameState.players[ws.id].name} oyundan ayrıldı`);
            delete gameState.players[ws.id];
            
            // Diğer oyunculara bildir
            broadcast('player_left', ws.id, ws.id);
        }

        // Bu oyuncunun mermilerini temizle
        Object.keys(gameState.bullets).forEach(bulletId => {
            if (gameState.bullets[bulletId].ownerId === ws.id) {
                delete gameState.bullets[bulletId];
                wss.clients.forEach(client => {
                    if (client.readyState === WebSocket.OPEN) {
                        client.send(JSON.stringify({ event: 'bullet_destroyed', data: { id: bulletId } }));
                    }
                });
            }
        });
    });
});

// Periyodik temizlik - aktif olmayan oyuncuları kaldır
setInterval(() => {
    const now = Date.now();
    Object.keys(gameState.players).forEach(playerId => {
        if (now - gameState.players[playerId].lastUpdate > 30000) { // 30 saniye
            console.log(`${gameState.players[playerId].name} inaktif, kaldırılıyor`);
            delete gameState.players[playerId];
            
            wss.clients.forEach(client => {
                if (client.readyState === WebSocket.OPEN) {
                    client.send(JSON.stringify({ event: 'player_left', data: playerId }));
                }
            });
        }
    });

    // Eski mermileri temizle
    Object.keys(gameState.bullets).forEach(bulletId => {
        if (now - gameState.bullets[bulletId].createdAt > GAME_CONFIG.BULLET_LIFETIME) {
            delete gameState.bullets[bulletId];
            wss.clients.forEach(client => {
                if (client.readyState === WebSocket.OPEN) {
                    client.send(JSON.stringify({ event: 'bullet_destroyed', data: { id: bulletId } }));
                }
            });
        }
    });
}, 10000); // Her 10 saniyede bir

// Sunucuyu başlat
server.listen(PORT, () => {
    console.log(`🚀 2D Shooter Multiplayer Server çalışıyor: ${PORT}`);
    console.log(`📍 URL: https://shooter-game-gsgw.onrender.com`);
});

// Graceful shutdown
process.on('SIGTERM', () => {
    console.log('Sunucu kapatılıyor...');
    server.close(() => {
        console.log('Sunucu başarıyla kapatıldı');
        process.exit(0);
    });
});
