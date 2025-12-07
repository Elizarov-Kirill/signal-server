// Главный файл приложения - инициализация всех модулей
document.addEventListener('DOMContentLoaded', function() {
    // Инициализируем модули
    if (typeof auth !== 'undefined') auth.init();
    if (typeof ui !== 'undefined') ui.init();
    
    console.log('🎯 WebRTC Video Chat инициализирован');
    
    // Глобальные вспомогательные функции
    window.testTURNServer = function() {
        const testConnection = new RTCPeerConnection(Config.ICE_SERVERS);
        
        testConnection.onicecandidate = (event) => {
            if (event.candidate) {
                if (event.candidate.type === 'relay') {
                    ui.log('✅ TURN сервер работает!', 'success');
                }
            }
        };
        
        // Создаем пустой оффер для запуска ICE
        testConnection.createOffer().then(offer => {
            testConnection.setLocalDescription(offer);
        });
    };
});