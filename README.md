# 2D Shooter Multiplayer Server

Bu proje Godot Engine ile yapılmış 2D shooter oyunu için multiplayer sunucusudur.

## Özellikler

- ✅ Gerçek zamanlı multiplayer destek (WebSocket)
- ✅ Oyuncu hareket senkronizasyonu
- ✅ Ateş etme ve mermi sistemi
- ✅ Çarpışma ve hasar sistemi  
- ✅ Oyuncu skorları ve ölüm/respawn
- ✅ Ping/latency ölçümü
- ✅ Otomatik oyuncu temizleme

## Kurulum

### Sunucu (Render.com)

1. Repository'yi Render.com'a bağlayın
2. Environment Variables:
   - `NODE_ENV=production`
   - `PORT=10000` (Render otomatik atar)

### Godot Client

1. `NetworkManager.gd` dosyasını Project Settings > AutoLoad'a ekleyin
2. Server URL'yi düzenleyin: `wss://shooter-game-gsgw.onrender.com`
3. Oyunu build edin ve test edin

## API Endpoints

### WebSocket Events

#### Client → Server
- `player_join` - Oyuncu sunucuya katılır
- `player_move` - Hareket güncelleme  
- `player_shoot` - Ateş etme
- `bullet_hit` - Mermi çarpışması
- `ping` - Latency ölçümü

#### Server → Client  
- `current_players` - Mevcut oyuncular
- `player_joined` - Yeni oyuncu katıldı
- `player_left` - Oyuncu ayrıldı
- `player_moved` - Oyuncu hareket etti
- `bullet_created` - Mermi oluşturuldu
- `bullet_destroyed` - Mermi yok edildi
- `player_hit` - Oyuncu vuruldu
- `player_died` - Oyuncu öldü
- `pong` - Ping yanıtı

## Teknik Detaylar

- **Framework**: Node.js + Express + Socket.IO
- **Platform**: Render.com
- **Max Players**: 8
- **Tick Rate**: 60 FPS
- **Bullet Lifetime**: 3 saniye
- **Cleanup Interval**: 10 saniye

## Güvenlik

- Input validation
- Rate limiting (implicit via Socket.IO)
- Position boundaries
- Anti-cheat (velocity limits)

## Monitoring

- Player count tracking
- Automatic cleanup
- Connection health checks
- Error logging