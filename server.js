const WebSocket = require('ws');
const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');

const JWT_SECRET = 'your_jwt_secret_key_change_in_production';
const SERVER_PORT = 3000;

// Настройка БД
const pool = new Pool({
    user: 'webrtc_user',
    host: 'localhost',
    database: 'webrtc_chat',
    password: 'secure_password_123',
    port: 5432,
});

// Хранилище активных соединений
const clients = new Map();

// Функции для работы с пользователями
class UserManager {
    static async registerUser(username, password, email = null, displayName = null) {
        try {
            const passwordHash = await bcrypt.hash(password, 12);
            const result = await pool.query(
                `INSERT INTO users (username, password_hash, email, display_name) 
                 VALUES ($1, $2, $3, $4) 
                 RETURNING id, username, display_name, created_at`,
                [username, passwordHash, email, displayName || username]
            );
            return { success: true, user: result.rows[0] };
        } catch (error) {
            if (error.code === '23505') { // unique violation
                return { success: false, error: 'Пользователь с таким именем уже существует' };
            }
            return { success: false, error: error.message };
        }
    }

    static async authenticateUser(username, password) {
        try {
            const result = await pool.query(
                `SELECT id, username, password_hash, display_name 
                 FROM users WHERE username = $1`,
                [username]
            );
            
            if (result.rows.length === 0) {
                return { success: false, error: 'Пользователь не найден' };
            }
            
            const user = result.rows[0];
            const isValid = await bcrypt.compare(password, user.password_hash);
            
            if (!isValid) {
                return { success: false, error: 'Неверный пароль' };
            }
            
            return { 
                success: true, 
                user: { 
                    id: user.id, 
                    username: user.username, 
                    displayName: user.display_name 
                } 
            };
        } catch (error) {
            return { success: false, error: error.message };
        }
    }

    static async createSession(userId, socketId) {
        const sessionToken = jwt.sign({ userId, socketId }, JWT_SECRET, { expiresIn: '24h' });
        
        await pool.query(
            `INSERT INTO user_sessions (user_id, session_token, socket_id, expires_at) 
             VALUES ($1, $2, $3, NOW() + INTERVAL '24 hours')`,
            [userId, sessionToken, socketId]
        );
        
        return sessionToken;
    }

    static async validateSession(token) {
        try {
            const decoded = jwt.verify(token, JWT_SECRET);
            const result = await pool.query(
                `SELECT us.*, u.username, u.display_name 
                 FROM user_sessions us 
                 JOIN users u ON u.id = us.user_id 
                 WHERE us.session_token = $1 AND us.is_active = true AND us.expires_at > NOW()`,
                [token]
            );
            
            if (result.rows.length === 0) {
                return null;
            }
            
            return {
                userId: result.rows[0].user_id,
                username: result.rows[0].username,
                displayName: result.rows[0].display_name,
                socketId: result.rows[0].socket_id
            };
        } catch (error) {
            return null;
        }
    }

    static async updateUserOnlineStatus(userId, isOnline) {
        await pool.query(
            'UPDATE users SET is_online = $1, last_seen = NOW() WHERE id = $2',
            [isOnline, userId]
        );
    }

    static async joinRoom(userId, roomName) {
        try {
            // Находим или создаем комнату
            let roomResult = await pool.query(
                'SELECT id FROM rooms WHERE name = $1',
                [roomName]
            );
            
            if (roomResult.rows.length === 0) {
                roomResult = await pool.query(
                    'INSERT INTO rooms (name, created_by, is_public) VALUES ($1, $2, $3) RETURNING id',
                    [roomName, userId, true]
                );
            }
            
            const roomId = roomResult.rows[0].id;
            
            // Добавляем пользователя в комнату
            await pool.query(
                `INSERT INTO room_participants (user_id, room_id) 
                 VALUES ($1, $2) 
                 ON CONFLICT (user_id, room_id) DO UPDATE SET joined_at = NOW()`,
                [userId, roomId]
            );
            
            await this.updateUserOnlineStatus(userId, true);
            
            return { success: true, roomId };
        } catch (error) {
            return { success: false, error: error.message };
        }
    }

    static async leaveRoom(userId, roomName) {
        try {
            await pool.query(
                `DELETE FROM room_participants 
                 WHERE user_id = $1 AND room_id IN (SELECT id FROM rooms WHERE name = $2)`,
                [userId, roomName]
            );
            
            // Если пользователь не в других комнатах, помечаем как оффлайн
            const otherRooms = await pool.query(
                'SELECT 1 FROM room_participants WHERE user_id = $1 LIMIT 1',
                [userId]
            );
            
            if (otherRooms.rows.length === 0) {
                await this.updateUserOnlineStatus(userId, false);
            }
            
            return { success: true };
        } catch (error) {
            return { success: false, error: error.message };
        }
    }

    static async getRoomUsers(roomName) {
        try {
            const result = await pool.query(`
                SELECT u.id, u.username, u.display_name, u.is_online, u.last_seen
                FROM users u
                JOIN room_participants rp ON u.id = rp.user_id
                JOIN rooms r ON r.id = rp.room_id
                WHERE r.name = $1 AND u.is_online = true
                ORDER BY u.display_name
            `, [roomName]);
            
            return { success: true, users: result.rows };
        } catch (error) {
            return { success: false, error: error.message };
        }
    }

    static async cleanupInactiveUsers() {
        try {
            // Помечаем как оффлайн пользователей, которые не обновляли статус более 5 минут
            await pool.query(
                `UPDATE users 
                 SET is_online = false 
                 WHERE last_seen < NOW() - INTERVAL '5 minutes' AND is_online = true`
            );
            
            // Удаляем старые сессии
            await pool.query(
                `DELETE FROM user_sessions 
                 WHERE expires_at < NOW() - INTERVAL '1 day'`
            );
            
            console.log('🧹 Очистка неактивных пользователей выполнена');
        } catch (error) {
            console.error('Ошибка при очистке пользователей:', error);
        }
    }
}

// WebSocket сервер
const wss = new WebSocket.Server({ port: SERVER_PORT });

wss.on('connection', async (ws, req) => {
    const clientId = uuidv4();
    console.log(`🔗 Новое подключение: ${clientId}`);
    
    ws.clientId = clientId;
    ws.isAuthenticated = false;
    ws.user = null;
    ws.currentRoom = null;
    
    clients.set(clientId, ws);

    // Приветственное сообщение
    sendToClient(ws, { 
        type: 'welcome', 
        message: 'Connected to signal server',
        clientId 
    });

    ws.on('message', async (data) => {
        try {
            const message = JSON.parse(data.toString());
            await handleMessage(ws, message);
        } catch (error) {
            console.error('❌ Ошибка обработки сообщения:', error);
            sendToClient(ws, { type: 'error', message: 'Неверный формат сообщения' });
        }
    });

    ws.on('close', async () => {
        console.log(`🔌 Отключение: ${clientId}${ws.user ? ` (${ws.user.displayName})` : ''}`);
        
        if (ws.user) {
            await UserManager.leaveRoom(ws.user.userId, ws.currentRoom);
            await UserManager.updateUserOnlineStatus(ws.user.userId, false);
            
            // Уведомляем других пользователей в комнате
            if (ws.currentRoom) {
                broadcastToRoom(ws.currentRoom, {
                    type: 'user-left',
                    userId: ws.user.userId,
                    username: ws.user.username,
                    displayName: ws.user.displayName,
                    roomId: ws.currentRoom
                }, ws.clientId);
            }
        }
        
        clients.delete(clientId);
    });

    ws.on('error', (error) => {
        console.error(`❌ Ошибка WebSocket ${clientId}:`, error);
    });
});

async function handleMessage(ws, message) {
    console.log(`📨 Сообщение от ${ws.clientId}: ${message.type}`);

    try {
        switch (message.type) {
            case 'register':
                await handleRegister(ws, message);
                break;
                
            case 'login':
                await handleLogin(ws, message);
                break;
                
            case 'auth-token':
                await handleAuthToken(ws, message);
                break;
                
            case 'join-room':
                if (!ws.isAuthenticated) {
                    sendToClient(ws, { type: 'error', message: 'Требуется аутентификация' });
                    return;
                }
                await handleJoinRoom(ws, message);
                break;
                
            case 'leave-room':
                if (!ws.isAuthenticated) return;
                await handleLeaveRoom(ws, message);
                break;
                
            case 'get-users':
                if (!ws.isAuthenticated) return;
                await handleGetUsers(ws, message);
                break;
                
            case 'offer':
            case 'answer':
            case 'ice-candidate':
                if (!ws.isAuthenticated) return;
                handleWebRTCMessage(ws, message);
                break;

            case 'reject-call':
                if (!ws.isAuthenticated) return;
                handleRejectCall(ws, message);
                break;
                
            case 'ping':
                sendToClient(ws, { type: 'pong' });
                break;
                
            default:
                sendToClient(ws, { type: 'error', message: `Unknown message type: ${message.type}` });
        }
    } catch (error) {
        console.error('Ошибка обработки сообщения:', error);
        sendToClient(ws, { type: 'error', message: 'Внутренняя ошибка сервера' });
    }
}

async function handleRegister(ws, message) {
    const { username, password, email, displayName } = message;
    
    if (!username || !password) {
        sendToClient(ws, { type: 'register-error', message: 'Имя пользователя и пароль обязательны' });
        return;
    }
    
    if (username.length < 3) {
        sendToClient(ws, { type: 'register-error', message: 'Имя пользователя должно быть не менее 3 символов' });
        return;
    }
    
    if (password.length < 6) {
        sendToClient(ws, { type: 'register-error', message: 'Пароль должен быть не менее 6 символов' });
        return;
    }
    
    const result = await UserManager.registerUser(username, password, email, displayName);
    
    if (result.success) {
        sendToClient(ws, { 
            type: 'register-success', 
            message: 'Регистрация успешна. Теперь войдите в систему.',
            user: result.user 
        });
    } else {
        sendToClient(ws, { type: 'register-error', message: result.error });
    }
}

async function handleLogin(ws, message) {
    const { username, password } = message;
    
    if (!username || !password) {
        sendToClient(ws, { type: 'login-error', message: 'Имя пользователя и пароль обязательны' });
        return;
    }
    
    const authResult = await UserManager.authenticateUser(username, password);
    
    if (!authResult.success) {
        sendToClient(ws, { type: 'login-error', message: authResult.error });
        return;
    }
    
    const sessionToken = await UserManager.createSession(authResult.user.id, ws.clientId);
    
    ws.isAuthenticated = true;
    ws.user = {
        userId: authResult.user.id,
        username: authResult.user.username,
        displayName: authResult.user.displayName
    };
    
    sendToClient(ws, {
        type: 'login-success',
        user: ws.user,
        token: sessionToken,
        message: 'Аутентификация успешна'
    });
    
    console.log(`✅ Пользователь аутентифицирован: ${ws.user.displayName} (${ws.user.username})`);
}

async function handleAuthToken(ws, message) {
    const { token } = message;
    
    if (!token) {
        sendToClient(ws, { type: 'auth-error', message: 'Токен не предоставлен' });
        return;
    }
    
    const session = await UserManager.validateSession(token);
    
    if (!session) {
        sendToClient(ws, { type: 'auth-error', message: 'Неверный или просроченный токен' });
        return;
    }
    
    ws.isAuthenticated = true;
    ws.user = {
        userId: session.userId,
        username: session.username,
        displayName: session.displayName
    };
    
    // Обновляем socket_id в сессии
    await pool.query(
        'UPDATE user_sessions SET socket_id = $1 WHERE session_token = $2',
        [ws.clientId, token]
    );
    
    sendToClient(ws, {
        type: 'auth-success',
        user: ws.user,
        message: 'Сессия восстановлена'
    });
    
    console.log(`✅ Сессия восстановлена: ${ws.user.displayName}`);
}

async function handleJoinRoom(ws, message) {
    const { roomId } = message;
    
    if (!roomId) {
        sendToClient(ws, { type: 'error', message: 'Идентификатор комнаты обязателен' });
        return;
    }
    
    // Покидаем предыдущую комнату
    if (ws.currentRoom) {
        await UserManager.leaveRoom(ws.user.userId, ws.currentRoom);
    }
    
    const joinResult = await UserManager.joinRoom(ws.user.userId, roomId);
    
    if (!joinResult.success) {
        sendToClient(ws, { type: 'error', message: joinResult.error });
        return;
    }
    
    ws.currentRoom = roomId;
    
    // Получаем список пользователей в комнате
    const usersResult = await UserManager.getRoomUsers(roomId);
    
    sendToClient(ws, {
        type: 'room-joined',
        roomId: roomId,
        users: usersResult.users,
        yourId: ws.user.userId
    });
    
    // Уведомляем других пользователей
    broadcastToRoom(roomId, {
        type: 'user-joined',
        userId: ws.user.userId,
        username: ws.user.username,
        displayName: ws.user.displayName,
        roomId: roomId
    }, ws.clientId);
    
    console.log(`🚪 ${ws.user.displayName} вошел в комнату: ${roomId}`);
}

async function handleLeaveRoom(ws, message) {
    if (!ws.currentRoom) return;
    
    const roomId = ws.currentRoom;
    
    await UserManager.leaveRoom(ws.user.userId, roomId);
    
    // Уведомляем других пользователей
    broadcastToRoom(roomId, {
        type: 'user-left',
        userId: ws.user.userId,
        username: ws.user.username,
        displayName: ws.user.displayName,
        roomId: roomId
    }, ws.clientId);
    
    ws.currentRoom = null;
    
    sendToClient(ws, { type: 'room-left', roomId });
    console.log(`🚪 ${ws.user.displayName} покинул комнату: ${roomId}`);
}

async function handleGetUsers(ws, message) {
    const { roomId } = message;
    const targetRoom = roomId || ws.currentRoom;
    
    if (!targetRoom) {
        sendToClient(ws, { type: 'error', message: 'Не указана комната' });
        return;
    }
    
    const usersResult = await UserManager.getRoomUsers(targetRoom);
    
    if (usersResult.success) {
        sendToClient(ws, {
            type: 'room-users',
            roomId: targetRoom,
            users: usersResult.users
        });
    } else {
        sendToClient(ws, { type: 'error', message: usersResult.error });
    }
}

function handleWebRTCMessage(ws, message) {
    if (!ws.currentRoom || !message.target) return;
    
    // Добавляем информацию об отправителе
    message.sender = {
        userId: ws.user.userId,
        username: ws.user.username,
        displayName: ws.user.displayName
    };
    
    // Отправляем целевому пользователю
    const targetClient = findClientByUserId(message.target);
    if (targetClient) {
        sendToClient(targetClient, message);
        console.log(`📞 ${ws.user.displayName} → ${targetClient.user.displayName} (${message.type})`);
    } else {
        console.log(`❌ Целевой пользователь не найден: ${message.target}`);
    }
}

function handleRejectCall(ws, message) {
    if (!message.target) return;
    
    const targetClient = findClientByUserId(message.target);
    if (targetClient) {
        sendToClient(targetClient, {
            type: 'reject-call',
            sender: {
                userId: ws.user.userId,
                username: ws.user.username,
                displayName: ws.user.displayName
            }
        });
    }
}

// Вспомогательные функции
function sendToClient(ws, message) {
    if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(message));
    }
}

function broadcastToRoom(roomId, message, excludeClientId = null) {
    clients.forEach((client, clientId) => {
        if (client.isAuthenticated && client.currentRoom === roomId && clientId !== excludeClientId) {
            sendToClient(client, message);
        }
    });
}

function findClientByUserId(userId) {
    for (let [_, client] of clients) {
        if (client.isAuthenticated && client.user.userId === userId) {
            return client;
        }
    }
    return null;
}

// Периодическая очистка неактивных пользователей
setInterval(() => {
    UserManager.cleanupInactiveUsers();
}, 300000); // 5 минут

// Обработка graceful shutdown
process.on('SIGINT', async () => {
    console.log('🛑 Получен SIGINT. Завершение работы...');
    
    // Помечаем всех пользователей как оффлайн
    await pool.query('UPDATE users SET is_online = false WHERE is_online = true');
    
    // Закрываем все соединения
    clients.forEach((client) => {
        client.close();
    });
    
    await pool.end();
    process.exit(0);
});

console.log(`🚀 WebRTC Signaling Server запущен на порту ${SERVER_PORT}`);