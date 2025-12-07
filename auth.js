// Модуль аутентификации
const auth = {
    currentUser: null,
    authToken: null,

    init() {
        // Проверяем сохраненную сессию при загрузке
        const savedToken = localStorage.getItem(Config.STORAGE_KEYS.AUTH_TOKEN);
        if (savedToken) {
            this.log('🔄 Восстановление сессии...', 'info');
            signaling.connect(savedToken);
        } else {
            this.log('Добро пожаловать! Войдите или зарегистрируйтесь.', 'info');
        }
    },

    async register() {
        const username = document.getElementById('username').value;
        const password = document.getElementById('password').value;
        const displayName = document.getElementById('displayName').value || username;
        const email = document.getElementById('email').value;

        if (!username || !password) {
            alert('Имя пользователя и пароль обязательны');
            return;
        }

        this.log('📝 Регистрация...', 'info');

        // Ждем подключения если не подключены
        if (!signaling.ws || signaling.ws.readyState !== WebSocket.OPEN) {
            this.log('⏳ Ожидание подключения...', 'info');
            await signaling.connect();
            // Ждем немного чтобы соединение установилось
            await new Promise(resolve => setTimeout(resolve, 1000));
        }

        signaling.send({
            type: 'register',
            username,
            password,
            displayName,
            email
        });
    },

    async login() {
        const username = document.getElementById('username').value;
        const password = document.getElementById('password').value;

        if (!username || !password) {
            alert('Введите имя пользователя и пароль');
            return;
        }

        this.log('🔐 Вход...', 'info');

        // Ждем подключения если не подключены
        if (!signaling.ws || signaling.ws.readyState !== WebSocket.OPEN) {
            this.log('⏳ Ожидание подключения...', 'info');
            await signaling.connect();
            // Ждем немного чтобы соединение установилось
            await new Promise(resolve => setTimeout(resolve, 1000));
        }

        signaling.send({
            type: 'login',
            username,
            password
        });
    },

    logout() {
        localStorage.removeItem(Config.STORAGE_KEYS.AUTH_TOKEN);
        this.authToken = null;
        this.currentUser = null;
        
        if (signaling.ws) {
            signaling.ws.close();
        }
        
        signaling.resetConnection();
        
        ui.hideMainApp();
        this.showAuthSection();
        
        // Очищаем форму
        document.getElementById('password').value = '';
        
        this.log('🚪 Выход выполнен', 'warning');
    },

    showMainApp(user) {
        this.currentUser = user;
        this.authToken = localStorage.getItem(Config.STORAGE_KEYS.AUTH_TOKEN);
        
        ui.showMainApp(user);
        ui.updateUserInfo(user);
        
        this.log(`✅ Авторизован как: ${user.displayName}`, 'success');
    },

    showAuthSection() {
        document.getElementById('authSection').classList.remove('hidden');
    },

    handleAuthResponse(message) {
        switch (message.type) {
            case 'register-success':
                this.log('✅ Регистрация успешна! Теперь войдите.', 'success');
                alert('Регистрация успешна! Войдите в систему.');
                break;
                
            case 'register-error':
                this.log(`❌ Ошибка регистрации: ${message.message}`, 'error');
                alert(`Ошибка регистрации: ${message.message}`);
                break;
                
            case 'login-success':
                this.authToken = message.token;
                localStorage.setItem(Config.STORAGE_KEYS.AUTH_TOKEN, this.authToken);
                this.showMainApp(message.user);
                ui.enableRoomButton();
                break;
                
            case 'login-error':
                this.log(`❌ Ошибка входа: ${message.message}`, 'error');
                alert(`Ошибка входа: ${message.message}`);
                break;
                
            case 'auth-success':
                this.authToken = localStorage.getItem(Config.STORAGE_KEYS.AUTH_TOKEN);
                this.showMainApp(message.user);
                ui.enableRoomButton();
                break;
                
            case 'auth-error':
                this.log(`❌ Ошибка аутентификации: ${message.message}`, 'error');
                localStorage.removeItem(Config.STORAGE_KEYS.AUTH_TOKEN);
                break;
        }
    },

    log(message, type = 'info') {
        ui.log(message, type);
    }
};