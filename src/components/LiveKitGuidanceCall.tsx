import React, { useEffect, useRef, useState } from 'react';
import { Room, RoomEvent, Track } from 'livekit-client';
import { Loader2, Mic, MicOff, Phone, PhoneOff, Users, Wifi, Volume2 } from 'lucide-react';

type Props = { endpoint: string; title?: string; description?: string; copilotMode?: 'admin' | 'client' | 'off' };
type CallStatus = 'idle' | 'connecting' | 'connected' | 'error';

export const LiveKitGuidanceCall: React.FC<Props> = ({
  endpoint,
  title = 'Live audio guidance',
  description = 'Join the agency in a private audio call. Keep this panel open while you continue through your workspace.',
  copilotMode = 'off'
}) => {
  const [status, setStatus] = useState<CallStatus>('idle');
  const [micEnabled, setMicEnabled] = useState(false);
  const [participantCount, setParticipantCount] = useState(1);
  const [audioPlaybackBlocked, setAudioPlaybackBlocked] = useState(false);
  const [remoteAudioCount, setRemoteAudioCount] = useState(0);
  const [error, setError] = useState('');
  const [copilotConsent, setCopilotConsent] = useState(false);
  const [copilotDispatchStatus, setCopilotDispatchStatus] = useState<'idle' | 'not_enabled' | 'dispatched' | 'unavailable' | 'agent_connected' | 'receiving'>('idle');
  const [copilotMessages, setCopilotMessages] = useState<Array<{id:number;text:string;time:string}>>([]);
  const roomRef = useRef<Room | null>(null);
  const audioRef = useRef<HTMLDivElement | null>(null);
  const attachedTracksRef = useRef(new Set<Track>());

  const clearAudio = () => {
    if (audioRef.current) audioRef.current.replaceChildren();
    attachedTracksRef.current.clear();
    setRemoteAudioCount(0);
  };

  const leave = async () => {
    const room = roomRef.current;
    roomRef.current = null;
    if (room) {
      if (copilotMode === 'admin') room.unregisterTextStreamHandler('nexus.copilot');
      await room.disconnect();
    }
    clearAudio();
    setStatus('idle');
    setMicEnabled(false);
    setAudioPlaybackBlocked(false);
    setError('');
    setParticipantCount(1);
    if (copilotMode === 'admin') setCopilotDispatchStatus('idle');
  };

  useEffect(() => () => {
    const room = roomRef.current;
    roomRef.current = null;
    if (room) void room.disconnect();
  }, []);

  const resumeAudio = async () => {
    const room = roomRef.current;
    if (!room) return;
    try {
      // This function is called directly by the Enable sound tap.
      await room.startAudio();
      const elements = audioRef.current?.querySelectorAll('audio');
      if (elements) {
        for (const element of Array.from(elements)) {
          element.muted = false;
          element.volume = 1;
          await element.play();
        }
      }
      setAudioPlaybackBlocked(false);
      setError('');
    } catch (e: any) {
      setAudioPlaybackBlocked(true);
      setError(e?.message || 'Playback is still blocked. Check Android media volume and tap Enable sound again.');
    }
  };

  const join = async () => {
    setStatus('connecting');
    setError('');
    setAudioPlaybackBlocked(false);
    setCopilotMessages([]);
    if (copilotMode === 'client') setCopilotDispatchStatus(copilotConsent ? 'dispatched' : 'not_enabled');
    let joiningRoom: Room | null = null;
    try {
      joiningRoom = new Room({
        // Speakerphone-first capture: keep browser acoustic echo cancellation and
        // speech cleanup enabled on Android; mono avoids unnecessary stereo capture.
        audioCaptureDefaults: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      // Prime the browser audio context inside the Join button gesture for Android Chrome.
      void joiningRoom.startAudio().catch(() => undefined);
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ copilotConsent: copilotMode === 'client' && copilotConsent })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || 'The audio call could not be prepared. Please try again.');
      if (!data.serverUrl || !data.token) throw new Error('LiveKit did not return valid room credentials.');
      if (copilotMode === 'client') setCopilotDispatchStatus(data.copilotStatus || (copilotConsent ? 'unavailable' : 'not_enabled'));

      const room = joiningRoom;
      if (!room) throw new Error('Audio room could not be initialized.');
      if (copilotMode === 'admin') {
        room.registerTextStreamHandler('nexus.copilot', async (reader, participantInfo) => {
          if (!participantInfo.identity.startsWith('agent-')) return;
          try {
            const message = (await reader.readAll()).trim();
            if (message) {
              setCopilotDispatchStatus('receiving');
              setCopilotMessages(items => [...items, { id: Date.now() + Math.random(), text: message, time: new Date().toLocaleTimeString() }].slice(-30));
            }
          } catch (streamError) {
            console.warn('Could not read private copilot message', streamError);
          }
        });
      }
      room.on(RoomEvent.TrackSubscribed, async (track, publication, participant) => {
        if (track.kind !== Track.Kind.Audio || !audioRef.current || attachedTracksRef.current.has(track)) return;
        attachedTracksRef.current.add(track);
        const element = track.attach() as HTMLAudioElement;
        element.autoplay = true;
        element.muted = false;
        element.volume = 1;
        element.setAttribute('playsinline', 'true');
        element.setAttribute('webkit-playsinline', 'true');
        element.preload = 'auto';
        element.dataset.participant = participant.identity;
        // Keep the media element in the rendered document tree. A negative
        // z-index/fully hidden ancestor can interfere with mobile playback.
        Object.assign(element.style, { position: 'fixed', left: '0', top: '0', width: '1px', height: '1px', opacity: '0.01', pointerEvents: 'none' });
        audioRef.current.appendChild(element);
        setRemoteAudioCount(count => count + 1);
        try {
          await element.play();
        } catch {
          setAudioPlaybackBlocked(true);
        }
      });
      room.on(RoomEvent.TrackUnsubscribed, (track) => {
        const wasAttached = attachedTracksRef.current.delete(track);
        const detached = track.detach();
        detached.forEach(element => element.remove());
        if (wasAttached) setRemoteAudioCount(count => Math.max(0, count - 1));
      });
      room.on(RoomEvent.ParticipantConnected, (participant) => {
        setParticipantCount(room.remoteParticipants.size + 1);
        if (copilotMode === 'admin' && participant.identity.startsWith('agent-')) setCopilotDispatchStatus('agent_connected');
      });
      room.on(RoomEvent.ParticipantDisconnected, (participant) => {
        setParticipantCount(Math.max(1, room.remoteParticipants.size + 1));
        if (copilotMode === 'admin' && participant.identity.startsWith('agent-')) setCopilotDispatchStatus('dispatched');
      });
      room.on(RoomEvent.AudioPlaybackStatusChanged, () => setAudioPlaybackBlocked(!room.canPlaybackAudio));
      room.on(RoomEvent.MediaDevicesError, (deviceError) => {
        setError('Microphone/device error: ' + (deviceError?.message || 'Check microphone permission and ensure another app or browser tab is not using the microphone.'));
      });
      room.on(RoomEvent.Disconnected, () => {
        if (roomRef.current === room) {
          roomRef.current = null;
          clearAudio();
          setStatus('idle');
          setMicEnabled(false);
          setAudioPlaybackBlocked(false);
          setParticipantCount(1);
        }
      });

      await room.connect(data.serverUrl, data.token);
      roomRef.current = room;
      if (copilotMode === 'admin' && Array.from(room.remoteParticipants.values()).some(p => p.identity.startsWith('agent-'))) setCopilotDispatchStatus('agent_connected');
      void room.startAudio().catch(() => setAudioPlaybackBlocked(true));
      await room.localParticipant.setMicrophoneEnabled(true);
      setMicEnabled(true);
      setParticipantCount(room.remoteParticipants.size + 1);
      setStatus('connected');

      for (const participant of room.remoteParticipants.values()) {
        for (const publication of participant.audioTrackPublications.values()) {
          if (publication.track && audioRef.current && !publication.track.isMuted && !attachedTracksRef.current.has(publication.track)) {
            attachedTracksRef.current.add(publication.track);
            const element = publication.track.attach() as HTMLAudioElement;
            element.autoplay = true;
            element.muted = false;
            element.volume = 1;
            element.setAttribute('playsinline', 'true');
            element.setAttribute('webkit-playsinline', 'true');
            element.preload = 'auto';
            element.dataset.participant = participant.identity;
            Object.assign(element.style, { position: 'fixed', left: '0', top: '0', width: '1px', height: '1px', opacity: '0.01', pointerEvents: 'none' });
            audioRef.current.appendChild(element);
            setRemoteAudioCount(count => count + 1);
            void element.play().catch(() => setAudioPlaybackBlocked(true));
          }
        }
      }
      setAudioPlaybackBlocked(!room.canPlaybackAudio);
    } catch (e: any) {
      const room = roomRef.current || joiningRoom;
      roomRef.current = null;
      if (room) {
        if (copilotMode === 'admin') room.unregisterTextStreamHandler('nexus.copilot');
        await room.disconnect().catch(() => undefined);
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
      setError('');
    } catch (e: any) {
      setError(e?.message || 'Could not change microphone state. Check microphone permission.');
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
            <button type="button" onClick={() => void resumeAudio()} className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-3 py-2 text-xs font-semibold text-white"><Volume2 size={14}/> Enable sound</button>
            <button type="button" onClick={() => void toggleMicrophone()} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700" aria-pressed={micEnabled}>
              {micEnabled ? <Mic size={14}/> : <MicOff size={14}/>} {micEnabled ? 'Mute' : 'Unmute'}
            </button>
            <button type="button" onClick={() => void leave()} className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-3 py-2 text-xs font-semibold text-white"><PhoneOff size={14}/> Leave</button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {copilotMode === 'client' && <label className="flex max-w-md items-start gap-2 text-xs leading-5 text-slate-600"><input type="checkbox" checked={copilotConsent} onChange={e => setCopilotConsent(e.target.checked)} className="mt-1"/> <span>I agree that my microphone audio may be sent to Boson Higgs Realtime for AI assistance during this consultation. The copilot listens to my microphone only and sends private text suggestions to the agency consultant; it will not speak or publish audio into the call. Provider data handling policies apply.</span></label>}
            <button type="button" onClick={() => void join()} disabled={status === 'connecting'} className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2.5 text-xs font-semibold text-white disabled:opacity-60">
              {status === 'connecting' ? <Loader2 size={14} className="animate-spin"/> : <Wifi size={14}/>}
              {status === 'connecting' ? 'Connecting…' : 'Join audio call'}
            </button>
          </div>
        )}
      </div>
      {error && <div role="alert" className="px-4 py-3 text-xs text-red-700">{error}</div>}
      {copilotMode === 'client' && status === 'connected' && <div className="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-600">{copilotDispatchStatus === 'dispatched' ? 'AI copilot dispatch requested. Your consultant can see it join shortly.' : copilotDispatchStatus === 'unavailable' ? 'AI copilot could not be started. The audio call remains available; please tell your consultant.' : copilotDispatchStatus === 'not_enabled' ? 'AI copilot is off for this call because consent was not enabled.' : 'AI copilot status: ' + copilotDispatchStatus}</div>}
      {copilotMode === 'admin' && <div className="border-t border-slate-100 bg-slate-50 px-4 py-3"><div className="mb-2 flex items-center justify-between"><p className="text-xs font-semibold text-slate-800">Private AI copilot</p><span className="text-[10px] text-slate-500">{copilotDispatchStatus === 'receiving' ? 'Receiving suggestions' : copilotDispatchStatus === 'agent_connected' ? 'Agent joined · waiting for client speech' : copilotDispatchStatus === 'dispatched' ? 'Dispatched · waiting for agent' : 'Text only · Admin only'}</span></div>{copilotMessages.length ? <div className="max-h-64 space-y-2 overflow-y-auto">{copilotMessages.map(item => <div key={item.id} className="rounded-lg border border-indigo-100 bg-white p-3"><p className="whitespace-pre-wrap text-xs leading-5 text-slate-700">{item.text}</p><p className="mt-1 text-[10px] text-slate-400">{item.time}</p></div>)}</div> : <p className="text-xs text-slate-500">Suggestions will appear here after a client has consented and the copilot joins.</p>}</div>}
      <div ref={audioRef} className="pointer-events-none fixed left-0 top-0 h-px w-px overflow-visible" aria-label="Audio playback"/>
      <div className="px-4 py-3 text-xs leading-5 text-slate-600">
        {description} This call uses microphone audio only. Camera, video publishing, screen sharing, and recording are not enabled. For speakerphone use, keep the phone about an arm's length from your mouth and reduce speaker volume if the other person hears echo.
        {status === 'connected' && <span className="ml-1">Remote audio tracks received: {remoteAudioCount}. If this stays at 0, the other participant has not published an audio track to this room.</span>}
        {status === 'idle' && <span className="ml-1">For a real call test, use two separate devices. One phone split-screen cannot reliably provide two independent microphone sessions.</span>}
      </div>
      {status === 'connected' && <div className="flex items-center gap-2 border-t border-slate-100 px-4 py-2 text-[11px] text-emerald-700"><span className="h-2 w-2 rounded-full bg-emerald-500"/> LiveKit connection active. You can continue navigating this portal during the call.</div>}
    </section>
  );
};
