// Модуль пользовательского интерфейса
const ui = {
    init() {
        this.log('🚀 WebRTC Video Chat загружен', 'success');
        
        // Автообновление списка пользователей
        setInterval(() => {
            if (webrtc.currentRoom && signaling.ws && signaling.ws.readyState === WebSocket.OPEN) {
                this.refreshUsersList();
            }
        }, 10000); // Каждые 10 секунд
    },

    log(message, type = 'info') {
        const logContainer = document.getElementById('logContainer');
        const timestamp = new Date().toLocaleTimeString();
        const logEntry = document.createElement('div');
        logEntry.className = `log-entry log-${type}`;
        logEntry.innerHTML = `<strong>[${timestamp}]</strong> ${message}`;
        logContainer.appendChild(logEntry);
        logContainer.scrollTop = logContainer.scrollHeight;
        console.log(`[${type}] ${message}`);
    },

    updateStatus(status, message) {
        const statusEl = document.getElementById('status');
        statusEl.className = `status ${status}`;
        
        const statusIcons = {
            'connected': '🟢',
            'disconnected': '🔴', 
            'connecting': '🟡'
        };
        
        statusEl.innerHTML = `${statusIcons[status]} ${message}`;
    },

    showMainApp(user) {
        document.getElementById('authSection').classList.add('hidden');
        document.getElementById('mainApp').classList.remove('hidden');
    },

    hideMainApp() {
        document.getElementById('mainApp').classList.add('hidden');
        document.getElementById('authSection').classList.remove('hidden');
    },

    updateUserInfo(user) {
        document.getElementById('userInfo').innerHTML = `
            👤 <strong>${user.displayName}</strong> (${user.username})
            <br><small>ID: ${user.userId}</small>
        `;
    },

    enableRoomButton() {
        document.getElementById('roomBtn').disabled = false;
    },

    disableRoomButton() {
        document.getElementById('roomBtn').disabled = true;
    },

    enableCallButton() {
        document.getElementById('callBtn').disabled = false;
    },

    disableCallButton() {
        document.getElementById('callBtn').disabled = true;
    },

    enableHangupButton() {
        document.getElementById('hangupBtn').disabled = false;
    },

    disableHangupButton() {
        document.getElementById('hangupBtn').disabled = true;
    },

    joinRoom() {
        if (!signaling.ws || signaling.ws.readyState !== WebSocket.OPEN) {
            alert('Сначала подключитесь к серверу');
            return;
        }
        
        const roomId = prompt('Введите идентификатор комнаты:', 'general');
        if (!roomId) return;
        
        signaling.send({
            type: 'join-room',
            roomId: roomId
        });
        
        this.log(`Запрос на вход в комнату: ${roomId}`, 'info');
    },

    refreshUsersList() {
        if (signaling.ws && signaling.ws.readyState === WebSocket.OPEN && webrtc.currentRoom) {
            signaling.send({
                type: 'get-users',
                roomId: webrtc.currentRoom
            });
        }
    },

    updateUsersList() {
        const usersContainer = document.getElementById('usersContainer');
        usersContainer.innerHTML = '';
        
        if (webrtc.usersInRoom.length === 0) {
            usersContainer.innerHTML = '<div class="user-item">Нет пользователей в комнате</div>';
            return;
        }
        
        webrtc.usersInRoom.forEach(user => {
            const userItem = document.createElement('div');
            userItem.className = 'user-item';
            
            const isCurrentUser = user.id === auth.currentUser?.userId;
            const isOnline = user.is_online;
            
            if (isCurrentUser) {
                userItem.innerHTML = `
                    <div>
                        <span class="online-dot"></span>
                        <strong>${user.display_name}</strong> (Вы) 
                        <br><small>${user.username}</small>
                    </div>
                `;
            } else {
                userItem.innerHTML = `
                    <div>
                        <span class="${isOnline ? 'online-dot' : 'offline-dot'}"></span>
                        <strong>${user.display_name}</strong>
                        <br><small>${user.username}</small>
                        ${isOnline ? `<br><small>${new Date(user.last_seen).toLocaleTimeString()}</small>` : '<br><small>не в сети</small>'}
                    </div>
                    ${isOnline ? `<button class="call-btn btn-info" onclick="webrtc.callUser(${user.id})">📞 Позвонить</button>` : ''}
                `;
            }
            usersContainer.appendChild(userItem);
        });
    }
};