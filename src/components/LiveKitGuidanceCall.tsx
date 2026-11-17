import React, { useEffect, useRef, useState } from 'react';
import { Room, RoomEvent, Track } from 'livekit-client';
import { Loader2, Mic, MicOff, Phone, PhoneOff, Users, Wifi, Volume2, Headphones } from 'lucide-react';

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
  const [audioPlaybackBlocked, setAudioPlaybackBlocked] = useState(false);
  const [remoteAudioCount, setRemoteAudioCount] = useState(0);
  const [localMicTest, setLocalMicTest] = useState(false);
  const [error, setError] = useState('');
  const roomRef = useRef<Room | null>(null);
  const audioRef = useRef<HTMLDivElement | null>(null);
  const micTestStreamRef = useRef<MediaStream | null>(null);
  const micTestAudioRef = useRef<HTMLAudioElement | null>(null);

  const clearAudio = () => {
    if (audioRef.current) audioRef.current.replaceChildren();
    setRemoteAudioCount(0);
  };

  const stopMicTest = () => {
    micTestStreamRef.current?.getTracks().forEach(track => track.stop());
    micTestStreamRef.current = null;
    if (micTestAudioRef.current) {
      micTestAudioRef.current.pause();
      micTestAudioRef.current.srcObject = null;
      micTestAudioRef.current.remove();
      micTestAudioRef.current = null;
    }
    setLocalMicTest(false);
  };

  const leave = async () => {
    const room = roomRef.current;
    roomRef.current = null;
    if (room) await room.disconnect();
    clearAudio();
    setStatus('idle');
    setMicEnabled(false);
    setAudioPlaybackBlocked(false);
    setError('');
    setParticipantCount(1);
  };

  useEffect(() => () => {
    const room = roomRef.current;
    roomRef.current = null;
    if (room) void room.disconnect();
    micTestStreamRef.current?.getTracks().forEach(track => track.stop());
    if (micTestAudioRef.current) {
      micTestAudioRef.current.pause();
      micTestAudioRef.current.srcObject = null;
    }
  }, []);

  const startMicTest = async () => {
    setError('');
    try {
      // Local loopback is only a microphone/speaker check, not a conference call.
      // Use headphones to prevent acoustic feedback.
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false
      });
      micTestStreamRef.current = stream;
      const audio = document.createElement('audio');
      audio.autoplay = true;
      audio.controls = true;
      audio.muted = false;
      audio.volume = 1;
      audio.setAttribute('playsinline', 'true');
      audio.srcObject = stream;
      micTestAudioRef.current = audio;
      // Mobile browsers may refuse playback from a detached audio element.
      // Attach it to the visible test area so the user can press Play if autoplay is blocked.
      audioRef.current?.appendChild(audio);
      setLocalMicTest(true);
      try {
        await audio.play();
      } catch {
        setError('Microphone permission is active, but Android blocked automatic playback. Press Play on the audio player below and check media volume.');
      }
    } catch (e: any) {
      stopMicTest();
      setError(e?.message || 'Microphone test failed. Allow microphone access and check your device.');
    }
  };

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
    stopMicTest();
    setStatus('connecting');
    setError('');
    setAudioPlaybackBlocked(false);
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || 'The audio call could not be prepared. Please try again.');
      if (!data.serverUrl || !data.token) throw new Error('LiveKit did not return valid room credentials.');

      const room = new Room({ adaptiveStream: false, dynacast: false });
      room.on(RoomEvent.TrackSubscribed, async (track, publication, participant) => {
        if (track.kind !== Track.Kind.Audio || !audioRef.current) return;
        const element = track.attach() as HTMLAudioElement;
        element.autoplay = true;
        element.muted = false;
        element.volume = 1;
        element.setAttribute('playsinline', 'true');
        element.dataset.participant = participant.identity;
        audioRef.current.appendChild(element);
        setRemoteAudioCount(count => count + 1);
        try {
          await element.play();
        } catch {
          setAudioPlaybackBlocked(true);
        }
      });
      room.on(RoomEvent.TrackUnsubscribed, (track) => {
        const detached = track.detach();
        detached.forEach(element => element.remove());
        setRemoteAudioCount(count => Math.max(0, count - detached.length));
      });
      room.on(RoomEvent.ParticipantConnected, () => setParticipantCount(room.remoteParticipants.size + 1));
      room.on(RoomEvent.ParticipantDisconnected, () => setParticipantCount(Math.max(1, room.remoteParticipants.size + 1)));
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
      await room.localParticipant.setMicrophoneEnabled(true);
      setMicEnabled(true);
      setParticipantCount(room.remoteParticipants.size + 1);
      setStatus('connected');

      for (const participant of room.remoteParticipants.values()) {
        for (const publication of participant.audioTrackPublications.values()) {
          if (publication.track && audioRef.current && !publication.track.isMuted) {
            const element = publication.track.attach() as HTMLAudioElement;
            element.autoplay = true;
            element.muted = false;
            element.volume = 1;
            element.setAttribute('playsinline', 'true');
            element.dataset.participant = participant.identity;
            audioRef.current.appendChild(element);
            setRemoteAudioCount(count => count + 1);
            void element.play().catch(() => setAudioPlaybackBlocked(true));
          }
        }
      }
      setAudioPlaybackBlocked(!room.canPlaybackAudio);
    } catch (e: any) {
      const room = roomRef.current;
      roomRef.current = null;
      if (room) await room.disconnect().catch(() => undefined);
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
            {status === 'idle' && <button type="button" onClick={() => void (localMicTest ? stopMicTest() : startMicTest())} className="inline-flex items-center gap-2 rounded-lg border border-emerald-700 px-3 py-2.5 text-xs font-semibold text-emerald-800">
              <Headphones size={14}/>{localMicTest ? 'Stop mic test' : 'Hear my microphone'}
            </button>}
            <button type="button" onClick={() => void join()} disabled={status === 'connecting'} className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2.5 text-xs font-semibold text-white disabled:opacity-60">
              {status === 'connecting' ? <Loader2 size={14} className="animate-spin"/> : <Wifi size={14}/>}
              {status === 'connecting' ? 'Connecting…' : 'Join audio call'}
            </button>
          </div>
        )}
      </div>
      {error && <div role="alert" className="px-4 py-3 text-xs text-red-700">{error}</div>}
      {localMicTest && <div className="px-4 py-2 text-xs text-amber-800">Microphone test is playing your own voice locally. Use headphones to avoid echo. This does not test the internet call.</div>}
      <div ref={audioRef} className={localMicTest ? 'flex items-center gap-3 px-4 py-3' : 'absolute h-px w-px overflow-hidden'} aria-label="Audio playback"/>
      <div className="px-4 py-3 text-xs leading-5 text-slate-600">
        {description} This call uses microphone audio only. Camera, video publishing, screen sharing, and recording are not enabled.
        {status === 'connected' && <span className="ml-1">Remote audio tracks received: {remoteAudioCount}. If this stays at 0, the other participant has not published an audio track to this room.</span>}
        {status === 'idle' && <span className="ml-1">For a real call test, use two separate devices. One phone split-screen cannot reliably provide two independent microphone sessions.</span>}
      </div>
      {status === 'connected' && <div className="flex items-center gap-2 border-t border-slate-100 px-4 py-2 text-[11px] text-emerald-700"><span className="h-2 w-2 rounded-full bg-emerald-500"/> LiveKit connection active. You can continue navigating this portal during the call.</div>}
    </section>
  );
};
