/* CineSync App v4.1 - Video Sync Fix */

var db = null;
var roomRef = null;
var messagesRef = null;
var presenceRef = null;
var myPresenceRef = null;
var currentRoom = '';
var currentUser = '';
var player = null;
var videoSource = 'youtube';
var typingTimer = null;
var lastSyncTime = 0;  // Son sync zamanı - kendi sync'ini görmezden gelmek için

// ===== INIT =====
document.addEventListener('DOMContentLoaded', function() {
    initWatchRoom();
});

function initWatchRoom() {
    var params = new URLSearchParams(window.location.search);
    currentRoom = params.get('room');

    if (!currentRoom) {
        showToast('Hata', 'Oda kodu bulunamadi!');
        setTimeout(function() { window.location.href = 'index.html'; }, 2000);
        return;
    }

    document.getElementById('roomCode').textContent = 'ROOM: ' + currentRoom;
    document.getElementById('nicknameModal').classList.remove('hidden');
    document.getElementById('nicknameInput').focus();
}

function setNickname() {
    var input = document.getElementById('nicknameInput');
    var name = input.value.trim();

    if (!name || name.length < 2) {
        showToast('Hata', 'En az 2 karakter gir!');
        return;
    }

    currentUser = name;
    document.getElementById('userBadge').textContent = currentUser;
    document.getElementById('nicknameModal').classList.add('hidden');

    initFirebase();
}

// ===== FIREBASE =====
function initFirebase() {
    try {
        var config = window.CS_CFG;
        if (!config || !config.apiKey) {
            config = {
                apiKey: "AIzaSyDiFa6RjkuqdEbz8L9YsrBD1Be5shgAjUg",
                authDomain: "plane-gr.firebaseapp.com",
                databaseURL: "https://plane-gr-default-rtdb.firebaseio.com",
                projectId: "plane-gr",
                storageBucket: "plane-gr.firebasestorage.app",
                messagingSenderId: "764208760476",
                appId: "1:764208760476:web:19f6aa746f6270ad568f59"
            };
        }

        firebase.initializeApp(config);
        db = firebase.database();

        setupRoom();
    } catch (err) {
        console.error('Firebase init hatasi:', err);
        showToast('Hata', 'Firebase baglanti hatasi!');
    }
}

function setupRoom() {
    var basePath = 'cinesync/rooms/' + currentRoom;
    roomRef = db.ref(basePath);
    messagesRef = db.ref(basePath + '/messages');
    presenceRef = db.ref(basePath + '/presence');

    roomRef.child('owner').once('value').then(function(snap) {
        if (!snap.exists()) {
            roomRef.child('owner').set(currentUser);
            roomRef.child('created').set(firebase.database.ServerValue.TIMESTAMP);
        }

        joinPresence();

        // Listen messages
        messagesRef.limitToLast(50).on('child_added', function(snap) {
            var msg = snap.val();
            if (msg && msg.user !== currentUser) {
                displayMessage(msg);
            }
        });

        // ===== VIDEO SYNC FIX - Sadece baskalarindan gelenleri dinle =====
        roomRef.child('video').on('value', function(snap) {
            var data = snap.val();
            if (!data) return;

            // KENDI gonderdigin sync'i GORMEZDEN GEL - bu sonsuz donguyu engeller
            if (data.sender === currentUser) return;

            // Cok eski mesajlari gormezden gel (5 saniyeden eski)
            var now = Date.now();
            if (data.timestamp && (now - data.timestamp) > 5000) return;

            if (data.action === 'load' && data.videoId) {
                if (data.source === 'youtube') {
                    createYouTubePlayer(data.videoId, false); // false = sync'den geliyor, broadcast etme
                } else {
                    createDirectPlayer(data.videoId, false);
                }
            } else if (data.action === 'play' && player && player.playVideo) {
                // Sadece 2 saniyeden fazla fark varsa seek et (surekli seek engeli)
                var currentTime = player.getCurrentTime ? player.getCurrentTime() : 0;
                if (Math.abs(currentTime - data.time) > 2) {
                    player.seekTo(data.time, true);
                }
                player.playVideo();
            } else if (data.action === 'pause' && player && player.pauseVideo) {
                var currentTime = player.getCurrentTime ? player.getCurrentTime() : 0;
                if (Math.abs(currentTime - data.time) > 2) {
                    player.seekTo(data.time, true);
                }
                player.pauseVideo();
            }
        });

        // Presence
        presenceRef.on('value', function(snap) {
            var users = snap.val() || {};
            var count = Object.keys(users).length;
            document.getElementById('userCount').textContent = count + ' kisi';

            if (count === 0) {
                setTimeout(function() {
                    presenceRef.once('value').then(function(s) {
                        if (!s.exists() || Object.keys(s.val() || {}).length === 0) {
                            roomRef.remove();
                        }
                    });
                }, 5000);
            }
        });

        // Typing
        roomRef.child('typing').on('value', function(snap) {
            var typing = snap.val() || {};
            var others = Object.keys(typing).filter(function(u) { return u !== currentUser; });
            var indicator = document.getElementById('typingIndicator');
            if (others.length > 0) {
                indicator.classList.add('show');
                document.getElementById('typingStatus').textContent = others.join(', ') + ' yaziyor...';
            } else {
                indicator.classList.remove('show');
                document.getElementById('typingStatus').textContent = '';
            }
        });

        // Cheats
        roomRef.child('cheats').limitToLast(1).on('child_added', function(snap) {
            var cheat = snap.val();
            if (cheat && cheat.user !== currentUser) {
                executeCheat(cheat.type, cheat.user);
            }
        });

        addSystemMessage(currentUser + ' odaya katildi!');
        sendSystemMessage(currentUser + ' odaya katildi!');
        showToast('Baglandi!', currentRoom + ' odasina katildin.');
    });
}

function joinPresence() {
    myPresenceRef = presenceRef.push();
    myPresenceRef.set({
        name: currentUser,
        joined: firebase.database.ServerValue.TIMESTAMP,
        lastSeen: firebase.database.ServerValue.TIMESTAMP
    });

    setInterval(function() {
        if (myPresenceRef) {
            myPresenceRef.child('lastSeen').set(firebase.database.ServerValue.TIMESTAMP);
        }
    }, 30000);

    myPresenceRef.onDisconnect().remove();
}

// ===== VIDEO =====
function setVideoSource(source) {
    videoSource = source;
    document.querySelectorAll('.source-tab').forEach(function(el) {
        el.classList.toggle('active', el.dataset.source === source);
    });
    var input = document.getElementById('videoUrl');
    input.placeholder = source === 'youtube' ? 'YouTube URL...' : 'Direct video URL...';
}

function loadVideo() {
    var url = document.getElementById('videoUrl').value.trim();
    if (!url) {
        showToast('Hata', 'URL gir!');
        return;
    }

    if (videoSource === 'youtube') {
        var videoId = extractYouTubeId(url);
        if (videoId) {
            createYouTubePlayer(videoId, true); // true = kullanici baslatti, broadcast et
        } else {
            showToast('Hata', 'Gecerli YouTube URL degil!');
        }
    } else {
        createDirectPlayer(url, true);
    }
}

function loadSample(id) {
    document.getElementById('videoUrl').value = 'https://youtube.com/watch?v=' + id;
    setVideoSource('youtube');
    loadVideo();
}

function extractYouTubeId(url) {
    var regExp = /^.*(youtu\.be\/|v\/|u\/\w\/|embed\/|watch\?v=|\&v=)([^#\&\?]*).*/;
    var match = url.match(regExp);
    return (match && match[2].length === 11) ? match[2] : null;
}

function createYouTubePlayer(videoId, shouldBroadcast) {
    document.getElementById('videoOverlay').classList.add('hidden');

    if (player && player.loadVideoById) {
        player.loadVideoById(videoId);
    } else if (typeof YT !== 'undefined' && YT.Player) {
        player = new YT.Player('player', {
            width: '100%',
            height: '100%',
            videoId: videoId,
            playerVars: { playsinline: 1, controls: 1, rel: 0 },
            events: {
                onStateChange: onPlayerStateChange
            }
        });
    } else {
        setTimeout(function() { createYouTubePlayer(videoId, shouldBroadcast); }, 1000);
        return;
    }

    // Sadece kullanici baslattiginda broadcast et (sync'den gelenlerde ETME)
    if (shouldBroadcast) {
        roomRef.child('video').set({
            action: 'load',
            videoId: videoId,
            source: 'youtube',
            sender: currentUser,  // Kimin gonderdigini belirt
            timestamp: firebase.database.ServerValue.TIMESTAMP
        });
    }
}

function createDirectPlayer(url, shouldBroadcast) {
    document.getElementById('videoOverlay').classList.add('hidden');
    var container = document.getElementById('player');
    container.innerHTML = '<video controls autoplay playsinline style="width:100%;height:100%;"><source src="' + url + '"></video>';

    if (shouldBroadcast) {
        roomRef.child('video').set({
            action: 'load',
            videoId: url,
            source: 'direct',
            sender: currentUser,
            timestamp: firebase.database.ServerValue.TIMESTAMP
        });
    }
}

function onPlayerStateChange(event) {
    if (!player || !player.getCurrentTime) return;
    var time = player.getCurrentTime();

    if (event.data === YT.PlayerState.PLAYING) {
        roomRef.child('video').set({
            action: 'play',
            time: time,
            sender: currentUser,  // Kimin gonderdigini belirt
            timestamp: firebase.database.ServerValue.TIMESTAMP
        });
    } else if (event.data === YT.PlayerState.PAUSED) {
        roomRef.child('video').set({
            action: 'pause',
            time: time,
            sender: currentUser,
            timestamp: firebase.database.ServerValue.TIMESTAMP
        });
    }
}

// ===== CHAT =====
function sendMessage() {
    var input = document.getElementById('chatInput');
    var text = input.value.trim();
    if (!text) return;

    messagesRef.push({
        user: currentUser,
        text: text,
        timestamp: firebase.database.ServerValue.TIMESTAMP,
        type: 'chat'
    });

    addMessage(currentUser, text, true);
    input.value = '';
}

function handleKeyPress(e) {
    if (e.key === 'Enter') sendMessage();
}

function handleTyping() {
    var typingRef = roomRef.child('typing').child(currentUser);
    typingRef.set(firebase.database.ServerValue.TIMESTAMP);
    typingRef.onDisconnect().remove();

    clearTimeout(typingTimer);
    typingTimer = setTimeout(function() {
        typingRef.remove();
    }, 2000);
}

function addMessage(user, text, isOwn) {
    var container = document.getElementById('chatMessages');
    var div = document.createElement('div');
    div.className = 'message ' + (isOwn ? 'own' : '');

    var colors = ['#e50914', '#ff6b6b', '#f39c12', '#9b59b6', '#3498db', '#1abc9c'];
    var color = colors[user.length % colors.length];
    var time = new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });

    div.innerHTML = '<div class="message-header"><div class="message-avatar" style="background:' + color + '20;color:' + color + ';">' + user[0].toUpperCase() + '</div><span class="message-name" style="color:' + (isOwn ? '#ff6b6b' : color) + ';">' + escapeHtml(user) + '</span><span class="message-time">' + time + '</span></div><div class="message-body">' + escapeHtml(text) + '</div>';

    container.appendChild(div);
    container.scrollTop = container.scrollHeight;
}

function displayMessage(msg) {
    if (msg.type === 'system') {
        addSystemMessage(msg.text);
    } else {
        addMessage(msg.user, msg.text, false);
    }
}

function addSystemMessage(text) {
    var container = document.getElementById('chatMessages');
    var div = document.createElement('div');
    div.className = 'message system';
    div.innerHTML = '<div class="message-body">' + escapeHtml(text) + '</div>';
    container.appendChild(div);
    container.scrollTop = container.scrollHeight;
}

function sendSystemMessage(text) {
    messagesRef.push({
        user: 'Sistem',
        text: text,
        timestamp: firebase.database.ServerValue.TIMESTAMP,
        type: 'system'
    });
}

function escapeHtml(text) {
    var div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

// ===== CHEAT =====
function toggleCheatMenu() {
    document.getElementById('cheatMenu').classList.toggle('show');
}

function sendCheat(type) {
    document.getElementById('cheatMenu').classList.remove('show');

    roomRef.child('cheats').push({
        type: type,
        user: currentUser,
        timestamp: firebase.database.ServerValue.TIMESTAMP
    });

    executeCheat(type, currentUser);
}

function executeCheat(type, fromUser) {
    switch(type) {
        case 'heart':
            createHeartRain();
            showToast('❤️ Kalp Yagmuru!', fromUser + ' kalp yagmuru gonderdi!');
            break;
        case 'message':
            var msgs = ['Seninle film izlemek en guzel sey! 🥰', 'Bu filmi seninle izlemek cok ozel 💕', 'Gozlerin filmden guzel 😍', 'Seni cok seviyorum! ❤️'];
            showCheatPopup('💌', 'Surpriz Mesaj', msgs[Math.floor(Math.random() * msgs.length)]);
            break;
        case 'hint':
            var hints = ['Bu sahnede dikkatli izle! 👀', 'Karakterin son cumlesini hatirla... 🤔', 'Arka plandaki detaya dikkat et! 🔍', 'Muzik degisince olaylar kopacak! 🎵'];
            showCheatPopup('💡', 'Film Ipucu', hints[Math.floor(Math.random() * hints.length)]);
            break;
        case 'reaction':
            createEmojiExplosion();
            showToast('😍 Emoji Patlamasi!', fromUser + ' emoji patlamasi yapti!');
            break;
        case 'love':
            showCheatPopup('🔥', 'Ask Modu Aktif!', 'Seninle her film romantik komedi! 💕');
            createHeartRain();
            setTimeout(createEmojiExplosion, 500);
            break;
    }
}

function createHeartRain() {
    var effect = document.getElementById('cheatEffect');
    effect.classList.add('active');
    var hearts = ['❤️', '💖', '💕', '💗', '💝'];
    for (var i = 0; i < 30; i++) {
        (function(idx) {
            setTimeout(function() {
                var heart = document.createElement('div');
                heart.className = 'heart-rain';
                heart.textContent = hearts[Math.floor(Math.random() * hearts.length)];
                heart.style.left = Math.random() * 100 + '%';
                heart.style.animationDuration = (Math.random() * 2 + 2) + 's';
                heart.style.fontSize = (Math.random() * 20 + 15) + 'px';
                effect.appendChild(heart);
                setTimeout(function() { heart.remove(); }, 4000);
            }, idx * 100);
        })(i);
    }
    setTimeout(function() { effect.classList.remove('active'); }, 4000);
}

function createEmojiExplosion() {
    var emojis = ['😍', '🥰', '😘', '💖', '✨', '🌟', '💫', '🎉'];
    for (var i = 0; i < 15; i++) {
        (function(idx) {
            setTimeout(function() {
                var el = document.createElement('div');
                el.className = 'reaction-float';
                el.textContent = emojis[Math.floor(Math.random() * emojis.length)];
                el.style.left = (Math.random() * 80 + 10) + '%';
                el.style.bottom = '15%';
                document.body.appendChild(el);
                setTimeout(function() { el.remove(); }, 2500);
            }, idx * 100);
        })(i);
    }
}

function showCheatPopup(emoji, title, message) {
    document.getElementById('cheatEmoji').textContent = emoji;
    document.getElementById('cheatTitle').textContent = title;
    document.getElementById('cheatMessage').textContent = message;
    document.getElementById('cheatPopup').classList.add('show');
    setTimeout(function() { document.getElementById('cheatPopup').classList.remove('show'); }, 4000);
}

function closeCheatPopup() {
    document.getElementById('cheatPopup').classList.remove('show');
}

function quickSurprise() {
    sendCheat('heart');
    setTimeout(function() { sendCheat('message'); }, 600);
}

// ===== UTILS =====
function copyRoomCode() {
    var code = currentRoom;
    navigator.clipboard.writeText(code).then(function() {
        showToast('Kopyalandi!', 'Oda kodu: ' + code);
    }).catch(function() {
        var el = document.createElement('textarea');
        el.value = code;
        document.body.appendChild(el);
        el.select();
        document.execCommand('copy');
        document.body.removeChild(el);
        showToast('Kopyalandi!', 'Oda kodu: ' + code);
    });
}

function shareRoom() {
    var url = window.location.href;
    navigator.clipboard.writeText(url).then(function() {
        showToast('Davet Linki!', 'Link kopyalandi!');
    }).catch(function() {
        var el = document.createElement('textarea');
        el.value = url;
        document.body.appendChild(el);
        el.select();
        document.execCommand('copy');
        document.body.removeChild(el);
        showToast('Davet Linki!', 'Link kopyalandi!');
    });
}

function goHome() {
    if (myPresenceRef) myPresenceRef.remove();
    window.location.href = 'index.html';
}

function showToast(title, msg) {
    document.getElementById('toastTitle').textContent = title;
    document.getElementById('toastMsg').textContent = msg;
    var toast = document.getElementById('toast');
    toast.classList.add('show');
    setTimeout(function() { toast.classList.remove('show'); }, 3000);
}

function toggleEmoji() {
    var emojis = ['❤️', '😂', '🔥', '👏', '😍', '🥰', '✨', '🎉'];
    var emoji = emojis[Math.floor(Math.random() * emojis.length)];
    var input = document.getElementById('chatInput');
    input.value += emoji;
    input.focus();
}

// ===== CLEANUP =====
window.addEventListener('beforeunload', function() {
    if (myPresenceRef) myPresenceRef.remove();
});

document.addEventListener('click', function(e) {
    if (!e.target.closest('.room-actions')) {
        var menu = document.getElementById('cheatMenu');
        if (menu) menu.classList.remove('show');
    }
});

document.getElementById('nicknameInput').addEventListener('keypress', function(e) {
    if (e.key === 'Enter') setNickname();
});
