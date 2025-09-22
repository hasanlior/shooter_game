const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const cors = require('cors');

const app = express();
const server = http.createServer(app);
const io = socketIo(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST"]
    }
});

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

// Socket bağlantıları
io.on('connection', (socket) => {
    console.log(`Oyuncu bağlandı: ${socket.id}`);

    // Yeni oyuncu katıldı
    socket.on('player_join', (data) => {
        if (Object.keys(players).length >= GAME_CONFIG.MAX_PLAYERS) {
            socket.emit('server_full');
            return;
        }

        players[socket.id] = {
            id: socket.id,
            name: data.name || `Player_${socket.id.substring(0, 6)}`,
            x: Math.random() * GAME_CONFIG.WORLD_WIDTH,
            y: 100,
            velocityX: 0,
            velocityY: 0,
            direction: 1, // 1 = right, -1 = left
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
        socket.emit('current_players', players);
        
        // Diğer oyunculara yeni oyuncuyu bildir
        socket.broadcast.emit('player_joined', players[socket.id]);
        
        console.log(`${players[socket.id].name} oyuna katıldı`);
    });

    // Oyuncu hareket güncelleme
    socket.on('player_move', (data) => {
        if (!players[socket.id]) return;

        const player = players[socket.id];
        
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
        socket.broadcast.emit('player_moved', {
            id: socket.id,
            x: player.x,
            y: player.y,
            velocityX: player.velocityX,
            velocityY: player.velocityY,
            direction: player.direction,
            isOnFloor: player.isOnFloor,
            jumpCount: player.jumpCount,
            isFlipped: player.isFlipped,
            isShooting: player.isShooting
        });
    });

    // Ateş etme
    socket.on('player_shoot', (data) => {
        if (!players[socket.id]) return;

        const player = players[socket.id];
        const bulletId = `bullet_${bulletIdCounter++}`;
        
        const bullet = {
            id: bulletId,
            ownerId: socket.id,
            ownerName: player.name,
            x: data.x || player.x,
            y: data.y || player.y,
            direction: data.direction || player.direction,
            speed: GAME_CONFIG.BULLET_SPEED,
            createdAt: Date.now()
        };

        bullets[bulletId] = bullet;

        // Tüm oyunculara mermi bilgisini gönder
        io.emit('bullet_created', bullet);

        // Mermiyi belirli süre sonra temizle
        setTimeout(() => {
            if (bullets[bulletId]) {
                delete bullets[bulletId];
                io.emit('bullet_destroyed', { id: bulletId });
            }
        }, GAME_CONFIG.BULLET_LIFETIME);

        console.log(`${player.name} ateş etti - Mermi ID: ${bulletId}`);
    });

    // Mermi çarpışması
    socket.on('bullet_hit', (data) => {
        if (!bullets[data.bulletId] || !players[data.targetId]) return;

        const bullet = bullets[data.bulletId];
        const target = players[data.targetId];
        const shooter = players[bullet.ownerId];

        // Kendi kendine vuramaz
        if (bullet.ownerId === data.targetId) return;

        // Hasar uygula
        target.health -= 25;
        
        if (shooter) {
            shooter.score += 10;
        }

        // Mermiyi yok et
        delete bullets[data.bulletId];
        io.emit('bullet_destroyed', { id: data.bulletId });

        // Hasar bilgisini gönder
        io.emit('player_hit', {
            targetId: data.targetId,
            shooterId: bullet.ownerId,
            damage: 25,
            targetHealth: target.health
        });

        // Eğer öldüyse respawn
        if (target.health <= 0) {
            target.health = 100;
            target.x = Math.random() * GAME_CONFIG.WORLD_WIDTH;
            target.y = 100;
            target.score = Math.max(0, target.score - 5);

            if (shooter) {
                shooter.score += 25; // Kill bonus
            }

            io.emit('player_died', {
                playerId: data.targetId,
                killerId: bullet.ownerId,
                respawnX: target.x,
                respawnY: target.y
            });

            console.log(`${target.name} öldürüldü, respawn edildi`);
        }
    });

    // Oyuncu ayrıldı
    socket.on('disconnect', () => {
        if (players[socket.id]) {
            console.log(`${players[socket.id].name} oyundan ayrıldı`);
            delete players[socket.id];
            
            // Diğer oyunculara bildir
            socket.broadcast.emit('player_left', socket.id);
        }

        // Bu oyuncunun mermilerini temizle
        Object.keys(bullets).forEach(bulletId => {
            if (bullets[bulletId].ownerId === socket.id) {
                delete bullets[bulletId];
                io.emit('bullet_destroyed', { id: bulletId });
            }
        });
    });

    // Ping/Pong için
    socket.on('ping', () => {
        socket.emit('pong');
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