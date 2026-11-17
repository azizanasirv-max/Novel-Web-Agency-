import React, { useEffect, useRef, useState } from 'react';
import { Room, RoomEvent, Track } from 'livekit-client';
import { Loader2, Mic, MicOff, Phone, PhoneOff, Users, Wifi } from 'lucide-react';

type Props = { endpoint: string; title?: string; description?: string };
type CallStatus = 'idle' | 'connecting' | 'connected' | 'error';

export const LiveKitGuidanceCall: React.FC<Props> = ({
  endpoint,
  title = 'Live audio guidance',
  description = 'Join the agency in a private audio call. Keep this panel open while you continue through your workspace.'
}) => {
  const [status, setStatus] = useState<CallStatus>('idle');
  const [micEnabled, setMicEnabled] = useState(false);
  const [participantCount, setParticipantCount] = useState(1);
  const [error, setError] = useState('');
  const roomRef = useRef<Room | null>(null);
  const audioRef = useRef<HTMLDivElement | null>(null);

  const clearAudio = () => {
    if (audioRef.current) audioRef.current.replaceChildren();
  };

  const leave = async () => {
    const room = roomRef.current;
    roomRef.current = null;
    if (room) await room.disconnect();
    clearAudio();
    setStatus('idle');
    setMicEnabled(false);
    setParticipantCount(1);
  };

  useEffect(() => () => {
    const room = roomRef.current;
    roomRef.current = null;
    if (room) void room.disconnect();
  }, []);

  const join = async () => {
    setStatus('connecting');
    setError('');
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || 'The audio call could not be prepared. Please try again.');
      if (!data.serverUrl || !data.token) throw new Error('LiveKit did not return valid room credentials.');

      const room = new Room({ adaptiveStream: true, dynacast: false });
      room.on(RoomEvent.TrackSubscribed, (track) => {
        if (track.kind !== Track.Kind.Audio || !audioRef.current) return;
        const element = track.attach();
        element.autoplay = true;
        element.setAttribute('playsinline', 'true');
        audioRef.current.appendChild(element);
      });
      room.on(RoomEvent.TrackUnsubscribed, (track) => {
        track.detach().forEach(element => element.remove());
      });
      room.on(RoomEvent.ParticipantConnected, () => setParticipantCount(room.remoteParticipants.size + 1));
      room.on(RoomEvent.ParticipantDisconnected, () => setParticipantCount(Math.max(1, room.remoteParticipants.size + 1)));
      room.on(RoomEvent.Disconnected, () => {
        if (roomRef.current === room) {
          roomRef.current = null;
          clearAudio();
          setStatus('idle');
          setMicEnabled(false);
          setParticipantCount(1);
        }
      });

      await room.connect(data.serverUrl, data.token);
      roomRef.current = room;
      await room.localParticipant.setMicrophoneEnabled(true);
      setMicEnabled(true);
      setParticipantCount(room.remoteParticipants.size + 1);
      setStatus('connected');
    } catch (e: any) {
      if (roomRef.current) {
        await roomRef.current.disconnect().catch(() => undefined);
        roomRef.current = null;
      }
      clearAudio();
      setStatus('error');
      setError(e?.message || 'Unable to connect to the audio call.');
    }
  };

  const toggleMicrophone = async () => {
    const room = roomRef.current;
    if (!room || status !== 'connected') return;
    try {
      await room.localParticipant.setMicrophoneEnabled(!micEnabled);
      setMicEnabled(!micEnabled);
    } catch (e: any) {
      setError(e?.message || 'Could not change microphone state.');
    }
  };

  return (
    <section className="mb-5 overflow-hidden rounded-2xl border border-emerald-200 bg-white shadow-sm" aria-label={title}>
      <div className="flex flex-wrap items-center justify-between gap-3 bg-emerald-50 px-4 py-3">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-700 text-white"><Phone size={18}/></span>
          <div>
            <h2 className="text-sm font-bold text-slate-900">{title}</h2>
            <p className="mt-0.5 text-[11px] text-slate-600">
              {status === 'connected' ? 'Connected · Audio only' : status === 'connecting' ? 'Connecting securely…' : 'Private audio-only consultation'}
            </p>
          </div>
        </div>
        {status === 'connected' ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-2 text-xs text-slate-600"><Users size={14}/>{participantCount}</span>
            <button type="button" onClick={() => void toggleMicrophone()} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700" aria-pressed={micEnabled}>
              {micEnabled ? <Mic size={14}/> : <MicOff size={14}/>} {micEnabled ? 'Mute' : 'Unmute'}
            </button>
            <button type="button" onClick={() => void leave()} className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-3 py-2 text-xs font-semibold text-white"><PhoneOff size={14}/> Leave</button>
          </div>
        ) : (
          <button type="button" onClick={() => void join()} disabled={status === 'connecting'} className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2.5 text-xs font-semibold text-white disabled:opacity-60">
            {status === 'connecting' ? <Loader2 size={14} className="animate-spin"/> : <Wifi size={14}/>}
            {status === 'connecting' ? 'Connecting…' : 'Join audio call'}
          </button>
        )}
      </div>
      {error && <div role="alert" className="px-4 py-3 text-xs text-red-700">{error}</div>}
      <div ref={audioRef} className="sr-only" aria-label="Remote participant audio"/>
      <div className="px-4 py-3 text-xs leading-5 text-slate-600">
        {description} This call uses microphone audio only. Camera, video publishing, screen sharing, and recording are not enabled.
      </div>
      {status === 'connected' && <div className="flex items-center gap-2 border-t border-slate-100 px-4 py-2 text-[11px] text-emerald-700"><span className="h-2 w-2 rounded-full bg-emerald-500"/> LiveKit connection active. You can continue navigating this portal during the call.</div>}
    </section>
  );
};
