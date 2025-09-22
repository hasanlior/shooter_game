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

// Oyuncu verileri
const players = {};
const bullets = {};
let bulletIdCounter = 0;

// Oyun konstları
const GAME_CONFIG = {
    WORLD_WIDTH: 2000,
    WORLD_HEIGHT: 1200,
    BULLET_SPEED: 950,
    BULLET_LIFETIME: 3000, // ms
    MAX_PLAYERS: 8
};

// Ana sayfa
app.get('/', (req, res) => {
    res.json({
        message: '2D Shooter Multiplayer Server',
        players: Object.keys(players).length,
        status: 'running'
    });
});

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
                    if (Object.keys(players).length >= GAME_CONFIG.MAX_PLAYERS) {
                        sendMessage('server_full');
                        return;
                    }

                    players[ws.id] = {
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
                        lastUpdate: Date.now()
                    };

                    // Yeni oyuncuya mevcut oyuncuları gönder
                    sendMessage('current_players', players);
                    
                    // Diğer oyunculara yeni oyuncuyu bildir
                    broadcast('player_joined', players[ws.id], ws.id);
                    
                    console.log(`${players[ws.id].name} oyuna katıldı`);
                    break;

                case 'player_move':
                    if (!players[ws.id]) return;

                    const player = players[ws.id];
                    
                    // Güvenlik kontrolleri
                    if (typeof data.x === 'number' && typeof data.y === 'number') {
                        player.x = Math.max(0, Math.min(data.x, GAME_CONFIG.WORLD_WIDTH));
                        player.y = Math.max(0, Math.min(data.y, GAME_CONFIG.WORLD_HEIGHT));
                    }
                    
                    if (typeof data.velocityX === 'number') {
                        player.velocityX = Math.max(-400, Math.min(data.velocityX, 400));
                    }
                    
                    if (typeof data.velocityY === 'number') {
                        player.velocityY = Math.max(-600, Math.min(data.velocityY, 600));
                    }

                    if (typeof data.direction === 'number') {
                        player.direction = data.direction;
                    }

                    if (typeof data.isOnFloor === 'boolean') {
                        player.isOnFloor = data.isOnFloor;
                    }

                    if (typeof data.jumpCount === 'number') {
                        player.jumpCount = Math.max(0, Math.min(data.jumpCount, 3));
                    }

                    if (typeof data.isFlipped === 'boolean') {
                        player.isFlipped = data.isFlipped;
                    }

                    if (typeof data.isShooting === 'boolean') {
                        player.isShooting = data.isShooting;
                    }

                    player.lastUpdate = Date.now();

                    // Diğer oyunculara güncellemeyi gönder
                    broadcast('player_moved', {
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
                    }, ws.id);
                    break;

                case 'player_shoot':
                    if (!players[ws.id]) return;

                    const shooter = players[ws.id];
                    const bulletId = `bullet_${bulletIdCounter++}`;
                    
                    const bullet = {
                        id: bulletId,
                        ownerId: ws.id,
                        ownerName: shooter.name,
                        x: data.x || shooter.x,
                        y: data.y || shooter.y,
                        direction: data.direction || shooter.direction,
                        speed: GAME_CONFIG.BULLET_SPEED,
                        createdAt: Date.now()
                    };

                    bullets[bulletId] = bullet;

                    // Tüm oyunculara mermi bilgisini gönder
                    wss.clients.forEach(client => {
                        if (client.readyState === WebSocket.OPEN) {
                            client.send(JSON.stringify({ event: 'bullet_created', data: bullet }));
                        }
                    });

                    // Mermiyi belirli süre sonra temizle
                    setTimeout(() => {
                        if (bullets[bulletId]) {
                            delete bullets[bulletId];
                            wss.clients.forEach(client => {
                                if (client.readyState === WebSocket.OPEN) {
                                    client.send(JSON.stringify({ event: 'bullet_destroyed', data: { id: bulletId } }));
                                }
                            });
                        }
                    }, GAME_CONFIG.BULLET_LIFETIME);

                    console.log(`${shooter.name} ateş etti - Mermi ID: ${bulletId}`);
                    break;

                case 'bullet_hit':
                    if (!bullets[data.bulletId] || !players[data.targetId]) return;

                    const bulletHit = bullets[data.bulletId];
                    const target = players[data.targetId];
                    const shooterHit = players[bulletHit.ownerId];

                    // Kendi kendine vuramaz
                    if (bulletHit.ownerId === data.targetId) return;

                    // Hasar uygula
                    target.health -= 25;
                    
                    if (shooterHit) {
                        shooterHit.score += 10;
                    }

                    // Mermiyi yok et
                    delete bullets[data.bulletId];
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

                default:
                    console.log('Bilinmeyen event:', event);
            }
            
        } catch (error) {
            console.error('Mesaj parse hatası:', error);
        }
    });

    // Oyuncu ayrıldı
    ws.on('close', () => {
        if (players[ws.id]) {
            console.log(`${players[ws.id].name} oyundan ayrıldı`);
            delete players[ws.id];
            
            // Diğer oyunculara bildir
            broadcast('player_left', ws.id, ws.id);
        }

        // Bu oyuncunun mermilerini temizle
        Object.keys(bullets).forEach(bulletId => {
            if (bullets[bulletId].ownerId === ws.id) {
                delete bullets[bulletId];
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
    Object.keys(players).forEach(playerId => {
        if (now - players[playerId].lastUpdate > 30000) { // 30 saniye
            console.log(`${players[playerId].name} inaktif, kaldırılıyor`);
            delete players[playerId];
            io.emit('player_left', playerId);
        }
    });

    // Eski mermileri temizle
    Object.keys(bullets).forEach(bulletId => {
        if (now - bullets[bulletId].createdAt > GAME_CONFIG.BULLET_LIFETIME) {
            delete bullets[bulletId];
            io.emit('bullet_destroyed', { id: bulletId });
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
