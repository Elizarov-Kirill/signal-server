// Конфигурация приложения
const Config = {
    // URL сигнального сервера
    SIGNALING_SERVER: 'wss://stalinvdote.ru/ws/',
    
    // Конфигурация ICE серверов
    ICE_SERVERS: {
        iceServers: [
            // STUN серверы
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' },
            
            // TURN серверы
            {
                urls: [
                    'turn:stalinvdote.ru:3478?transport=udp',
                    'turn:stalinvdote.ru:3478?transport=tcp'
                ],
                username: 'test',
                credential: 'test123'
            },
            
            // Публичные TURN серверы
            {
                urls: 'turn:openrelay.metered.ca:80',
                username: 'openrelayproject',
                credential: 'openrelayproject'
            }
        ]
    },
    
    // Настройки медиа
    MEDIA_CONSTRAINTS: {
        video: {
            width: { ideal: 640 },
            height: { ideal: 480 },
            frameRate: { ideal: 30 }
        },
        audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true
        }
    },
    
    // Настройки WebRTC
    OFFER_OPTIONS: {
        offerToReceiveAudio: true,
        offerToReceiveVideo: true,
        voiceActivityDetection: false
    },
    
    // Таймауты
    CALL_TIMEOUT: 30000, // 30 секунд
    RECONNECT_TIMEOUT: 5000, // 5 секунд
    STATS_INTERVAL: 2000, // 2 секунды
    
    // Ключи localStorage
    STORAGE_KEYS: {
        AUTH_TOKEN: 'webrtc_auth_token',
        USERNAME: 'webrtc_username'
    }
};