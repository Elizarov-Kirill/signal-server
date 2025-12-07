// Модуль сигнального сервера
const signaling = {
    ws: null,
    isConnected: false,

    async connect(token = null) {
        ui.updateStatus('connecting', 'Подключение к сигнальному серверу...');
        this.log(`Подключение к ${Config.SIGNALING_SERVER}`, 'info');

        try {
            this.ws = new WebSocket(Config.SIGNALING_SERVER);
            
            this.ws.onopen = () => {
                this.isConnected = true;
                ui.updateStatus('connected', '✅ Подключено к сигнальному серверу');
                this.log('WebSocket соединение установлено', 'success');
                
                // Если есть токен, восстанавливаем сессию
                if (token) {
                    this.send({
                        type: 'auth-token',
                        token: token
                    });
                }
            };
            
            this.ws.onmessage = (event) => {
                try {
                    const message = JSON.parse(event.data);
                    this.handleMessage(message);
                } catch (error) {
                    this.log(`Ошибка парсинга сообщения: ${error}`, 'error');
                }
            };
            
            this.ws.onclose = (event) => {
                this.isConnected = false;
                ui.updateStatus('disconnected', '🔴 Соединение закрыто');
                this.log(`Соединение закрыто. Код: ${event.code}`, 'warning');
                this.resetConnection();
                
                // Попытка переподключения
                if (auth.currentUser) {
                    setTimeout(() => {
                        if (auth.currentUser && !this.isConnected) {
                            this.log('🔄 Попытка переподключения...', 'info');
                            this.connect(auth.authToken);
                        }
                    }, Config.RECONNECT_TIMEOUT);
                }
            };
            
            this.ws.onerror = (error) => {
                this.isConnected = false;
                ui.updateStatus('disconnected', '🔴 Ошибка соединения');
                this.log(`Ошибка WebSocket: ${error}`, 'error');
            };
            
        } catch (error) {
            ui.updateStatus('disconnected', '🔴 Ошибка подключения');
            this.log(`Ошибка при создании WebSocket: ${error}`, 'error');
        }
    },

    handleMessage(message) {
        this.log(`Получено: ${message.type}`, 'info');
        
        // Обрабатываем приветственное сообщение
        if (message.type === 'welcome') {
            this.log(message.message || 'Подключено к серверу', 'success');
            return;
        }
        
        // Обрабатываем аутентификацию
        if (message.type.startsWith('register-') || 
            message.type.startsWith('login-') || 
            message.type.startsWith('auth-')) {
            auth.handleAuthResponse(message);
            return;
        }
        
        // Обрабатываем комнаты и пользователей
        switch (message.type) {
            case 'room-joined':
                webrtc.currentRoom = message.roomId;
                webrtc.usersInRoom = message.users;
                this.log(`🚪 Вошли в комнату: ${webrtc.currentRoom}`, 'success');
                ui.updateUsersList();
                break;
                
            case 'user-joined':
                if (!webrtc.usersInRoom.find(u => u.id === message.userId)) {
                    webrtc.usersInRoom.push({
                        id: message.userId,
                        username: message.username,
                        display_name: message.displayName
                    });
                }
                this.log(`👋 Вошел: ${message.displayName} (${message.username})`, 'info');
                ui.updateUsersList();
                break;
                
            case 'user-left':
                webrtc.usersInRoom = webrtc.usersInRoom.filter(u => u.id !== message.userId);
                this.log(`👋 Вышел: ${message.displayName}`, 'warning');
                ui.updateUsersList();
                
                if (message.userId === webrtc.targetUser) {
                    webrtc.hangUp();
                }
                break;
                
            case 'room-users':
                webrtc.usersInRoom = message.users;
                ui.updateUsersList();
                this.log(`🔄 Обновлен список пользователей: ${webrtc.usersInRoom.length} в комнате`, 'info');
                break;
                
            case 'offer':
                if (confirm(`Входящий видеовызов от ${message.sender.displayName}. Принять?`)) {
                    webrtc.handleOffer(message.sdp, message.sender.userId);
                } else {
                    this.send({
                        type: 'reject-call',
                        target: message.sender.userId
                    });
                }
                break;
                
            case 'answer':
                webrtc.handleAnswer(message.sdp);
                break;
                
            case 'ice-candidate':
                webrtc.handleIceCandidate(message.candidate);
                break;
                
            case 'reject-call':
                this.log(`❌ ${message.sender?.displayName || 'Пользователь'} отклонил вызов`, 'warning');
                webrtc.hangUp();
                break;
                
            case 'error':
                this.log(`❌ Ошибка: ${message.message}`, 'error');
                break;
                
            default:
                this.log(`❓ Неизвестный тип сообщения: ${message.type}`, 'warning');
        }
    },

    send(message) {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify(message));
        } else {
            this.log('❌ WebSocket не подключен', 'error');
            // Автоматически переподключаемся если нужно отправить сообщение
            if (auth.authToken) {
                this.log('🔄 Автоподключение...', 'info');
                this.connect(auth.authToken);
            }
        }
    },

    disconnect() {
        if (this.ws) {
            this.ws.close();
        }
        webrtc.hangUp();
        this.resetConnection();
        this.log('Отключено от сервера', 'warning');
    },

    resetConnection() {
        this.ws = null;
        this.isConnected = false;
        webrtc.currentRoom = null;
        webrtc.usersInRoom = [];
        webrtc.targetUser = null;
        
        ui.disableRoomButton();
        ui.disableCallButton();
        ui.disableHangupButton();
        
        ui.updateUsersList();
    },

    log(message, type = 'info') {
        ui.log(message, type);
    }
};