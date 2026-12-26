import { useCallback, useEffect, useState } from 'react';
import { Bell, BellOff } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { pushAPI } from '../api/client';

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export default function PushNotificationButton({ matchId = 'demo', fallbackOnClick = null, fallbackEnabled = false }) {
  const { isAuthenticated } = useAuth();
  const [supported, setSupported] = useState(false);
  const [vapidPublicKey, setVapidPublicKey] = useState('');
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  useEffect(() => {
    const ok =
      typeof window !== 'undefined' &&
      'serviceWorker' in navigator &&
      'PushManager' in window &&
      'Notification' in window;
    setSupported(ok);
    if (!ok) return;

    pushAPI
      .publicKey()
      .then((res) => {
        if (res?.enabled && res?.publicKey) setVapidPublicKey(res.publicKey);
      })
      .catch(() => {});

    navigator.serviceWorker.ready
      .then((reg) => reg.pushManager.getSubscription())
      .then((sub) => setSubscribed(Boolean(sub)))
      .catch(() => {});
  }, [isAuthenticated]);

  const handleSubscribe = useCallback(async () => {
    setBusy(true);
    setStatusMsg('');
    try {
      if (!isAuthenticated) {
        setStatusMsg('Sign in to enable wicket push alerts.');
        return;
      }
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        setStatusMsg('Notification permission denied.');
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      });
      await pushAPI.subscribe(sub.toJSON(), matchId);
      setSubscribed(true);
      setStatusMsg('Wicket push alerts enabled.');
    } catch (err) {
      setStatusMsg(err.friendlyMessage || 'Could not enable push notifications.');
    } finally {
      setBusy(false);
    }
  }, [isAuthenticated, matchId, vapidPublicKey]);

  const handleUnsubscribe = useCallback(async () => {
    setBusy(true);
    setStatusMsg('');
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        const endpoint = sub.endpoint;
        await sub.unsubscribe().catch(() => {});
        if (isAuthenticated) {
          await pushAPI.unsubscribe(endpoint).catch(() => {});
        }
      }
      setSubscribed(false);
      setStatusMsg('Wicket push alerts disabled.');
    } catch (err) {
      setStatusMsg(err.friendlyMessage || 'Could not unsubscribe.');
    } finally {
      setBusy(false);
    }
  }, [isAuthenticated]);

  // If browser doesn't support PushManager or server has no VAPID keys configured, fall back cleanly
  if (!supported || !vapidPublicKey) {
    if (!fallbackOnClick) return null;
    return (
      <button
        type="button"
        onClick={fallbackOnClick}
        className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
          fallbackEnabled
            ? 'border-live-bright/40 bg-live-bright/10 text-live-glow'
            : 'border-navy-600 bg-navy-950/60 text-slate-200 hover:border-navy-500 hover:text-white'
        }`}
      >
        {fallbackEnabled ? (
          <>
            <Bell className="h-3.5 w-3.5" aria-hidden="true" />
            Wicket Alerts On
          </>
        ) : (
          <>
            <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
            Enable Wicket Alerts
          </>
        )}
      </button>
    );
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        disabled={busy}
        onClick={subscribed ? handleUnsubscribe : handleSubscribe}
        className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
          subscribed
            ? 'border-live-bright/40 bg-live-bright/10 text-live-glow hover:bg-live-bright/20'
            : 'border-navy-600 bg-navy-950/60 text-slate-200 hover:border-navy-500 hover:text-white'
        }`}
        aria-pressed={subscribed}
      >
        {subscribed ? (
          <>
            <Bell className="h-3.5 w-3.5" aria-hidden="true" />
            {busy ? 'Updating...' : 'Unsubscribe Wicket Alerts'}
          </>
        ) : (
          <>
            <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
            {busy ? 'Enabling...' : 'Enable Wicket Push'}
          </>
        )}
      </button>
      {statusMsg && (
        <span className="text-[11px] text-amber-200" role="status">
          {statusMsg}
        </span>
      )}
    </div>
  );
}
