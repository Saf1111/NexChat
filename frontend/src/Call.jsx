import { useEffect, useRef, useState } from 'react';
import { Phone, PhoneOff, Video, Mic, MicOff, VideoOff } from 'lucide-react';

const ICE_SERVERS = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

export default function Call({ socketRef, socket, me, users, outgoing, clearOutgoing }) {
  const [call, setCall] = useState(null);
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [error, setError] = useState('');

  const callRef = useRef(null);
  const pcRef = useRef(null);
  const streamRef = useRef(null);
  const pendingIce = useRef([]);
  const remoteVideo = useRef(null);
  const localVideo = useRef(null);

  function setCurrent(next) {
    callRef.current = next;
    setCall(next);
  }

  function cleanup() {
    pcRef.current?.close();
    pcRef.current = null;

    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;

    pendingIce.current = [];
    setMuted(false);
    setCameraOff(false);
    setCurrent(null);
  }

  async function prepareMedia(type) {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: type === 'video',
    });

    streamRef.current = stream;
    if (localVideo.current) localVideo.current.srcObject = stream;
    return stream;
  }

  useEffect(() => {
    if (localVideo.current && streamRef.current) {
      localVideo.current.srcObject = streamRef.current;
    }
  }, [call]);

  function createPeer(callId) {
    const pc = new RTCPeerConnection(ICE_SERVERS);
    pcRef.current = pc;

    streamRef.current?.getTracks().forEach(track => {
      pc.addTrack(track, streamRef.current);
    });

    pc.ontrack = event => {
      if (remoteVideo.current) {
        remoteVideo.current.srcObject = event.streams[0];
      }
    };

    pc.onicecandidate = event => {
      if (event.candidate) {
        socketRef.current?.emit('call:signal', {
          callId,
          signal: { type: 'candidate', candidate: event.candidate },
        });
      }
    };

    return pc;
  }

  async function flushIce(pc) {
    for (const candidate of pendingIce.current) {
      await pc.addIceCandidate(candidate);
    }
    pendingIce.current = [];
  }

  function hangUp() {
    const current = callRef.current;
    if (current?.callId) {
      socketRef.current?.emit(
        current.status === 'incoming' ? 'call:reject' : 'call:end',
        { callId: current.callId }
      );
    }
    cleanup();
  }

  useEffect(() => {
    if (!socket) return;

    function incoming({ callId, caller, type }) {
      if (callRef.current) {
        socket.emit('call:reject', { callId });
        return;
      }

      setError('');
      setCurrent({ callId, peerId: caller, type, status: 'incoming' });
    }

    async function accepted({ callId }) {
      const current = callRef.current;
      if (!current || current.callId !== callId || current.status !== 'ringing') return;

      try {
        const pc = createPeer(callId);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);

        socket.emit('call:signal', {
          callId,
          signal: { type: 'offer', sdp: offer.sdp },
        });

        setCurrent({ ...current, status: 'active' });
      } catch (e) {
        setError(e.message);
        socket.emit('call:end', { callId });
        cleanup();
      }
    }

    async function signalReceived({ callId, signal }) {
      if (callRef.current?.callId !== callId) return;

      try {
        if (signal.type === 'offer') {
          const pc = pcRef.current || createPeer(callId);
          await pc.setRemoteDescription({
            type: 'offer',
            sdp: signal.sdp,
          });
          await flushIce(pc);

          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);

          socket.emit('call:signal', {
            callId,
            signal: { type: 'answer', sdp: answer.sdp },
          });

          setCurrent({ ...callRef.current, status: 'active' });
        } else if (signal.type === 'answer') {
          const pc = pcRef.current;
          if (!pc) return;
          await pc.setRemoteDescription({
            type: 'answer',
            sdp: signal.sdp,
          });
          await flushIce(pc);
        } else if (signal.type === 'candidate') {
          const candidate = new RTCIceCandidate(signal.candidate);
          const pc = pcRef.current;

          if (pc?.remoteDescription) {
            await pc.addIceCandidate(candidate);
          } else {
            pendingIce.current.push(candidate);
          }
        }
      } catch (e) {
        setError('Call connection failed.');
        socket.emit('call:end', { callId });
        cleanup();
      }
    }

    function ended({ callId }) {
      if (callRef.current?.callId === callId) cleanup();
    }

    function answeredElsewhere({ callId }) {
      if (callRef.current?.callId === callId) cleanup();
    }

    socket.on('call:incoming', incoming);
    socket.on('call:accepted', accepted);
    socket.on('call:signal', signalReceived);
    socket.on('call:ended', ended);
    socket.on('call:answered-elsewhere', answeredElsewhere);
    socket.on('disconnect', cleanup);

    return () => {
      socket.off('call:incoming', incoming);
      socket.off('call:accepted', accepted);
      socket.off('call:signal', signalReceived);
      socket.off('call:ended', ended);
      socket.off('call:answered-elsewhere', answeredElsewhere);
      socket.off('disconnect', cleanup);
      cleanup();
    };
  }, [socket]);

  useEffect(() => {
    if (!outgoing) return;
    clearOutgoing();

    async function start() {
      if (callRef.current) return;

      try {
        setError('');
        await prepareMedia(outgoing.type);

        const socket = socketRef.current;
        if (!socket?.connected) throw new Error('Not connected.');

        socket.timeout(8000).emit('call:invite', {
          recipient: outgoing.peerId,
          type: outgoing.type,
        }, (err, response) => {
          if (err || response?.error) {
            setError(response?.error || 'Call request timed out.');
            cleanup();
            return;
          }

          setCurrent({
            callId: response.callId,
            peerId: outgoing.peerId,
            type: outgoing.type,
            status: 'ringing',
          });
        });
      } catch (e) {
        setError(e.message);
        cleanup();
      }
    }

    start();
  }, [outgoing, clearOutgoing, socketRef]);

  async function answerCall() {
    const current = callRef.current;
    if (!current || current.status !== 'incoming') return;

    try {
      await prepareMedia(current.type);

      socketRef.current?.emit('call:accept', {
        callId: current.callId,
      }, response => {
        if (response?.error) {
          setError(response.error);
          cleanup();
          return;
        }

        setCurrent({ ...current, status: 'connecting' });
      });
    } catch (e) {
      setError(e.message);
      socketRef.current?.emit('call:reject', { callId: current.callId });
      cleanup();
    }
  }

  function toggleMute() {
    const track = streamRef.current?.getAudioTracks()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    setMuted(!track.enabled);
  }

  function toggleCamera() {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    setCameraOff(!track.enabled);
  }

  const peer = users.find(u => u.id === call?.peerId);
  if (!call && !error) return null;

  return (
    <div className="nexcall-overlay">
      <div className="nexcall-panel" role="dialog" aria-label="NexChat call">
        <h2>{call?.type === 'video' ? 'Video Call' : 'Voice Call'}</h2>
        <h3>{peer?.name || 'NexChat User'}</h3>

        {call && <p>{call.status}</p>}
        {error && <p role="alert">{error}</p>}

        {call?.type === 'video' && (
          <div className="nexcall-videos">
            <video ref={remoteVideo} autoPlay playsInline />
            <video ref={localVideo} autoPlay muted playsInline />
          </div>
        )}

        {call?.type === 'audio' && (
          <audio ref={remoteVideo} autoPlay />
        )}

        <div className="nexcall-controls">
          {call?.status === 'incoming' && (
            <button onClick={answerCall}>
              <Phone size={18} /> Accept
            </button>
          )}

          {call?.status !== 'incoming' && call && (
            <>
              <button onClick={toggleMute}>
                {muted ? <MicOff /> : <Mic />} Mute
              </button>

              {call.type === 'video' && (
                <button onClick={toggleCamera}>
                  {cameraOff ? <VideoOff /> : <Video />} Camera
                </button>
              )}
            </>
          )}

          {call && (
            <button onClick={hangUp}>
              <PhoneOff size={18} /> End
            </button>
          )}

          {!call && error && (
            <button onClick={() => setError('')}>Close</button>
          )}
        </div>
      </div>
    </div>
  );
}
