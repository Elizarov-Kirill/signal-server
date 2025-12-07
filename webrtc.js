// Модуль WebRTC
const webrtc = {
    localStream: null,
    remoteStream: null,
    peerConnection: null,
    currentRoom: null,
    usersInRoom: [],
    targetUser: null,
    callTimeout: null,
    statsInterval: null,

    async startMedia() {
        try {
            this.log('Запрос доступа к камере и микрофону...', 'info');
            
            this.localStream = await navigator.mediaDevices.getUserMedia(
                Config.MEDIA_CONSTRAINTS
            );
            
            document.getElementById('localVideo').srcObject = this.localStream;
            this.log('✅ Камера и микрофон активированы', 'success');
            ui.enableCallButton();
            
        } catch (error) {
            this.log(`❌ Ошибка доступа к медиа: ${error.message}`, 'error');
            alert('Не удалось получить доступ к камере/микрофону. Проверьте разрешения.');
        }
    },

    createPeerConnection() {
        try {
            this.peerConnection = new RTCPeerConnection(Config.ICE_SERVERS);
            
            // Добавляем локальный поток
            if (this.localStream) {
                this.localStream.getTracks().forEach(track => {
                    this.peerConnection.addTrack(track, this.localStream);
                });
            }
            
            // Обработчик удаленного потока
            this.peerConnection.ontrack = (event) => {
                this.log('Получен удаленный медиапоток', 'success');
                this.remoteStream = event.streams[0];
                document.getElementById('remoteVideo').srcObject = this.remoteStream;
            };
            
            // ICE кандидаты
            this.peerConnection.onicecandidate = (event) => {
                if (event.candidate) {
                    const cand = event.candidate;
                    console.log('ICE candidate:', {
                        type: cand.type,
                        protocol: cand.protocol,
                        address: cand.address,
                        candidate: cand.candidate
                    });
                    
                    // Логируем тип кандидата
                    if (cand.type === 'host') {
                        this.log(`ICE: локальный кандидат (${cand.protocol})`, 'info');
                    } else if (cand.type === 'srflx') {
                        this.log(`ICE: STUN кандидат (${cand.protocol})`, 'info');
                    } else if (cand.type === 'relay') {
                        this.log(`✅ ICE: TURN кандидат (${cand.protocol}) - NAT обход работает!`, 'success');
                    }
                    
                    if (this.targetUser) {
                        signaling.send({
                            type: 'ice-candidate',
                            target: this.targetUser,
                            candidate: event.candidate
                        });
                    }
                } else {
                    this.log('ICE: сбор кандидатов завершен', 'info');
                }
            };
            
            // Статус соединения
            this.peerConnection.onconnectionstatechange = () => {
                this.log(`Состояние соединения: ${this.peerConnection.connectionState}`, 'info');
                
                if (this.peerConnection.connectionState === 'connected') {
                    this.log('✅ PeerConnection установлено!', 'success');
                    ui.enableHangupButton();
                    this.startStats();
                } else if (this.peerConnection.connectionState === 'disconnected' || 
                          this.peerConnection.connectionState === 'failed') {
                    this.log('❌ Соединение прервано', 'error');
                    this.hangUp();
                }
            };
            
            // Обработка ошибок ICE
            this.peerConnection.oniceconnectionstatechange = () => {
                this.log(`ICE состояние: ${this.peerConnection.iceConnectionState}`, 'info');
            };
            
            this.log('PeerConnection создано', 'success');
            return true;
            
        } catch (error) {
            this.log(`❌ Ошибка создания PeerConnection: ${error}`, 'error');
            return false;
        }
    },

    async createOffer() {
        if (!this.currentRoom) {
            alert('Сначала войдите в комнату');
            return;
        }
        
        if (!this.peerConnection) {
            if (!this.createPeerConnection()) return;
        }
        
        // Выбираем пользователя для звонка
        const activeUsers = this.usersInRoom.filter(u => u.id !== auth.currentUser.userId);
        
        if (activeUsers.length === 0) {
            alert('Нет других пользователей в комнате');
            return;
        }
        
        // Если targetUser не установлен, выбираем первого
        if (!this.targetUser && activeUsers.length > 0) {
            if (activeUsers.length > 1) {
                const userList = activeUsers.map(u => `${u.display_name} (${u.username})`).join('\n');
                const selected = prompt(`Выберите пользователя:\n${userList}`, activeUsers[0].display_name);
                if (!selected) return;
                
                const selectedUser = activeUsers.find(u => 
                    u.display_name === selected || u.username === selected
                );
                if (!selectedUser) return;
                
                this.targetUser = selectedUser.id;
            } else {
                this.targetUser = activeUsers[0].id;
            }
        }
        
        try {
            const offer = await this.peerConnection.createOffer(Config.OFFER_OPTIONS);
            await this.peerConnection.setLocalDescription(offer);
            
            signaling.send({
                type: 'offer',
                target: this.targetUser,
                sdp: offer.sdp
            });
            
            const targetUserInfo = this.usersInRoom.find(u => u.id === this.targetUser);
            this.log(`📞 Звонок пользователю ${targetUserInfo?.display_name || this.targetUser}`, 'success');
            ui.disableCallButton();
            
            // Таймаут вызова
            this.callTimeout = setTimeout(() => {
                if (this.peerConnection && this.peerConnection.connectionState !== 'connected') {
                    this.log('❌ Таймаут вызова - ответ не получен', 'error');
                    this.hangUp();
                }
            }, Config.CALL_TIMEOUT);
            
        } catch (error) {
            this.log(`❌ Ошибка звонка: ${error}`, 'error');
        }
    },

    async handleOffer(offer, from) {
        this.targetUser = from;
        
        if (!this.peerConnection) {
            if (!this.createPeerConnection()) return;
        }
        
        try {
            await this.peerConnection.setRemoteDescription(new RTCSessionDescription({
                type: 'offer',
                sdp: offer
            }));
            
            const answer = await this.peerConnection.createAnswer();
            await this.peerConnection.setLocalDescription(answer);
            
            signaling.send({
                type: 'answer',
                target: from,
                sdp: answer.sdp
            });
            
            this.log(`📞 Принят входящий вызов от ${from}`, 'success');
            ui.enableHangupButton();
            
        } catch (error) {
            this.log(`❌ Ошибка обработки оффера: ${error}`, 'error');
        }
    },

    async handleAnswer(answer) {
        if (!this.peerConnection) return;
        
        try {
            await this.peerConnection.setRemoteDescription(new RTCSessionDescription({
                type: 'answer',
                sdp: answer
            }));
            this.log('✅ Ответ на вызов принят', 'success');
        } catch (error) {
            this.log(`❌ Ошибка обработки ответа: ${error}`, 'error');
        }
    },

    async handleIceCandidate(candidate) {
        if (!this.peerConnection) return;
        
        try {
            await this.peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
        } catch (error) {
            this.log(`❌ Ошибка добавления ICE кандидата: ${error}`, 'error');
        }
    },

    hangUp() {
        if (this.callTimeout) {
            clearTimeout(this.callTimeout);
            this.callTimeout = null;
        }
        
        if (this.statsInterval) {
            clearInterval(this.statsInterval);
            this.statsInterval = null;
        }
        
        if (this.peerConnection) {
            this.peerConnection.close();
            this.peerConnection = null;
        }
        
        if (document.getElementById('remoteVideo').srcObject) {
            document.getElementById('remoteVideo').srcObject = null;
        }
        
        this.targetUser = null;
        ui.enableCallButton();
        ui.disableHangupButton();
        document.getElementById('remoteStats').innerHTML = '';
        
        this.log('📞 Вызов завершен', 'warning');
    },

    toggleVideo() {
        if (this.localStream) {
            const videoTrack = this.localStream.getVideoTracks()[0];
            if (videoTrack) {
                videoTrack.enabled = !videoTrack.enabled;
                this.log(`Видео ${videoTrack.enabled ? 'включено' : 'выключено'}`, 'info');
            }
        }
    },

    toggleAudio() {
        if (this.localStream) {
            const audioTrack = this.localStream.getAudioTracks()[0];
            if (audioTrack) {
                audioTrack.enabled = !audioTrack.enabled;
                this.log(`Аудио ${audioTrack.enabled ? 'включено' : 'выключено'}`, 'info');
            }
        }
    },

    async switchCamera() {
        if (!this.localStream) return;
        
        try {
            const videoTrack = this.localStream.getVideoTracks()[0];
            const constraints = {
                video: {
                    deviceId: { exact: undefined }
                }
            };
            
            // Получаем список устройств
            const devices = await navigator.mediaDevices.enumerateDevices();
            const videoDevices = devices.filter(device => device.kind === 'videoinput');
            
            if (videoDevices.length < 2) {
                this.log('Доступна только одна камера', 'warning');
                return;
            }
            
            // Находим следующую камеру
            const currentDeviceId = videoTrack.getSettings().deviceId;
            const currentIndex = videoDevices.findIndex(device => device.deviceId === currentDeviceId);
            const nextIndex = (currentIndex + 1) % videoDevices.length;
            const nextDevice = videoDevices[nextIndex];
            
            constraints.video.deviceId = { exact: nextDevice.deviceId };
            
            // Получаем новый поток
            const newStream = await navigator.mediaDevices.getUserMedia(constraints);
            const newVideoTrack = newStream.getVideoTracks()[0];
            
            // Заменяем трек
            const sender = this.peerConnection ? this.peerConnection.getSenders().find(s => 
                s.track && s.track.kind === 'video') : null;
            
            if (sender) {
                await sender.replaceTrack(newVideoTrack);
            }
            
            // Обновляем локальный поток
            this.localStream.getVideoTracks().forEach(track => track.stop());
            this.localStream.removeTrack(this.localStream.getVideoTracks()[0]);
            this.localStream.addTrack(newVideoTrack);
            document.getElementById('localVideo').srcObject = this.localStream;
            
            this.log(`🔄 Переключено на камеру: ${nextDevice.label || 'Камера ' + (nextIndex + 1)}`, 'success');
            
        } catch (error) {
            this.log(`❌ Ошибка переключения камеры: ${error}`, 'error');
        }
    },

    startStats() {
        if (!this.peerConnection) return;
        
        this.statsInterval = setInterval(async () => {
            try {
                const stats = await this.peerConnection.getStats();
                let audioStats = '';
                let videoStats = '';
                
                stats.forEach(report => {
                    if (report.type === 'inbound-rtp' && report.kind === 'audio') {
                        audioStats = `
                            Аудио: ${report.bytesReceived} bytes<br>
                            Пакеты: ${report.packetsReceived}<br>
                            Потеряно: ${report.packetsLost || 0}
                        `;
                    }
                    if (report.type === 'inbound-rtp' && report.kind === 'video') {
                        videoStats = `
                            Видео: ${report.bytesReceived} bytes<br>
                            Пакеты: ${report.packetsReceived}<br>
                            Потеряно: ${report.packetsLost || 0}<br>
                            FPS: ${report.framesPerSecond || 'N/A'}
                        `;
                    }
                });
                
                document.getElementById('remoteStats').innerHTML = `
                    <div class="stat-item">${audioStats}</div>
                    <div class="stat-item">${videoStats}</div>
                `;
                
            } catch (error) {
                // Игнор ошибок статистики
            }
        }, Config.STATS_INTERVAL);
    },

    callUser(userId) {
        if (!this.peerConnection) {
            if (!this.createPeerConnection()) return;
        }
        this.targetUser = userId;
        this.createOffer();
    },

    log(message, type = 'info') {
        ui.log(message, type);
    }
};