(() => {
    const idleTimeoutMs = 5 * 60 * 1000;
    const heartbeatIntervalMs = 15000;
    const activityEvents = [
        'pointerdown',
        'pointermove',
        'keydown',
        'input',
        'wheel',
        'touchstart',
        'scroll'
    ];
    let stopCurrentSession = () => {};

    function start({ checkSession, onExpired, onError }) {
        stopCurrentSession();

        let lastActivityAt = Date.now();
        let lastHeartbeatAt = lastActivityAt;
        let idleTimeout = null;
        let heartbeatTimeout = null;
        let heartbeatInFlight = false;
        let heartbeatQueued = false;
        let stopped = false;
        const eventOptions = { passive: true };
        const activityChannel = typeof BroadcastChannel === 'function'
            ? new BroadcastChannel('autopro-session-activity')
            : null;

        function stop() {
            if (stopped) return;
            stopped = true;
            window.clearTimeout(idleTimeout);
            window.clearTimeout(heartbeatTimeout);
            activityEvents.forEach(eventName => {
                document.removeEventListener(eventName, recordActivity, eventOptions);
            });
            document.removeEventListener('visibilitychange', checkIdle);
            window.removeEventListener('focus', checkIdle);
            if (activityChannel) activityChannel.close();
            if (stopCurrentSession === stop) stopCurrentSession = () => {};
        }

        function expireSession(notifyOtherTabs = true) {
            if (stopped) return;
            if (notifyOtherTabs && activityChannel) {
                activityChannel.postMessage({ type: 'expired' });
            }
            stop();
            fetch('/api/logout', { method: 'POST', keepalive: true })
                .then(response => {
                    if (!response.ok) throw new Error('No se pudo cerrar la sesión inactiva.');
                })
                .catch(onError);
            onExpired();
        }

        function resetIdleTimeout() {
            window.clearTimeout(idleTimeout);
            idleTimeout = window.setTimeout(checkIdle, idleTimeoutMs);
        }

        function checkIdle() {
            if (stopped) return;
            const remainingMs = idleTimeoutMs - (Date.now() - lastActivityAt);
            if (remainingMs <= 0) {
                expireSession();
                return;
            }
            window.clearTimeout(idleTimeout);
            idleTimeout = window.setTimeout(checkIdle, remainingMs);
        }

        function scheduleHeartbeat() {
            if (stopped || heartbeatTimeout) return;
            const delayMs = Math.max(0, lastHeartbeatAt + heartbeatIntervalMs - Date.now());
            heartbeatTimeout = window.setTimeout(sendHeartbeat, delayMs);
        }

        async function sendHeartbeat() {
            heartbeatTimeout = null;
            if (stopped) return;
            if (Date.now() - lastActivityAt >= idleTimeoutMs) {
                expireSession();
                return;
            }
            if (heartbeatInFlight) {
                heartbeatQueued = true;
                return;
            }

            heartbeatInFlight = true;
            lastHeartbeatAt = Date.now();
            try {
                const result = await checkSession();
                if (!result || !result.usuario) {
                    expireSession();
                    return;
                }
            } catch (error) {
                onError(error);
            } finally {
                heartbeatInFlight = false;
                if (heartbeatQueued) {
                    heartbeatQueued = false;
                    scheduleHeartbeat();
                }
            }
        }

        function recordActivity() {
            if (Date.now() - lastActivityAt >= idleTimeoutMs) {
                expireSession();
                return;
            }
            lastActivityAt = Date.now();
            resetIdleTimeout();
            if (activityChannel) {
                activityChannel.postMessage({ type: 'activity', at: lastActivityAt });
            }
            scheduleHeartbeat();
        }

        function receiveActivity(event) {
            if (stopped || !event.data) return;
            if (event.data.type === 'expired') {
                expireSession(false);
                return;
            }
            if (event.data.type !== 'activity'
                || !Number.isFinite(event.data.at)
                || event.data.at <= lastActivityAt) return;
            lastActivityAt = event.data.at;
            resetIdleTimeout();
        }

        activityEvents.forEach(eventName => {
            document.addEventListener(eventName, recordActivity, eventOptions);
        });
        document.addEventListener('visibilitychange', checkIdle);
        window.addEventListener('focus', checkIdle);
        if (activityChannel) activityChannel.addEventListener('message', receiveActivity);
        idleTimeout = window.setTimeout(checkIdle, idleTimeoutMs);
        stopCurrentSession = stop;
        return stop;
    }

    window.AutoproSessionActivity = {
        start,
        stop: () => stopCurrentSession()
    };
})();
