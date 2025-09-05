import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Camera, Minimize2, Maximize2, AlertTriangle, RefreshCw } from 'lucide-react';

const WebcamComponent: React.FC = () => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const keepAliveRef = useRef<NodeJS.Timeout | null>(null);
  const isRequestingRef = useRef(false);
  const mountedRef = useRef(true);

  const [isStreaming, setIsStreaming] = useState(false);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [retryCount, setRetryCount] = useState(0);

  // **ANTI-GATING: Complete cleanup function**
  const cleanupStream = useCallback(() => {
    console.log('🧹 Cleaning up webcam resources');
    
    if (keepAliveRef.current) {
      clearInterval(keepAliveRef.current);
      keepAliveRef.current = null;
    }
    
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => {
        console.log(`🛑 Stopping ${track.kind} track`);
        track.stop();
      });
      streamRef.current = null;
    }
    
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    
    isRequestingRef.current = false;
  }, []);

  // **ANTI-GATING: Robust camera initialization**
  const startCamera = useCallback(async () => {
    // Prevent overlapping requests
    if (isRequestingRef.current || !mountedRef.current) {
      console.log('⏳ Camera request blocked - already in progress or unmounted');
      return;
    }

    isRequestingRef.current = true;
    setIsLoading(true);
    setError('');

    try {
      console.log(`🎥 Starting camera (attempt ${retryCount + 1})`);
      
      // Check if existing stream is still active
      if (streamRef.current?.active && videoRef.current?.srcObject) {
        console.log('✅ Existing stream is active, reusing');
        setIsStreaming(true);
        setIsLoading(false);
        isRequestingRef.current = false;
        return;
      }

      // Clean up any existing resources
      cleanupStream();

      // **Progressive constraint fallback for compatibility**
      const constraintOptions = [
        {
          video: {
            width: { ideal: 1280, min: 640 },
            height: { ideal: 720, min: 480 },
            frameRate: { ideal: 30, min: 15 }
          },
          audio: false
        },
        {
          video: {
            width: { ideal: 640 },
            height: { ideal: 480 },
            frameRate: { ideal: 15 }
          },
          audio: false
        },
        {
          video: true,
          audio: false
        }
      ];

      let stream: MediaStream | null = null;
      let lastError: Error | null = null;

      for (const constraints of constraintOptions) {
        if (!mountedRef.current) return;
        
        try {
          stream = await navigator.mediaDevices.getUserMedia(constraints);
          console.log('✅ Camera stream obtained with constraints:', constraints);
          break;
        } catch (err) {
          lastError = err as Error;
          console.warn('❌ Failed with constraints:', constraints);
          continue;
        }
      }

      if (!stream) {
        throw lastError || new Error('Unable to access camera with any constraints');
      }

      if (!mountedRef.current) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }

      streamRef.current = stream;

      // **Setup video element**
      if (!videoRef.current) {
        throw new Error('Video element not found');
      }

      const video = videoRef.current;
      video.muted = true;
      video.playsInline = true;
      video.autoplay = true;
      video.srcObject = stream;

      // **Force play with timeout protection**
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => {
          reject(new Error('Video play timeout'));
        }, 5000);

        video.onloadedmetadata = async () => {
          if (!mountedRef.current) {
            clearTimeout(timeout);
            reject(new Error('Component unmounted'));
            return;
          }

          try {
            await video.play();
            clearTimeout(timeout);
            console.log('✅ Video playing successfully');
            resolve();
          } catch (playErr) {
            clearTimeout(timeout);
            reject(playErr);
          }
        };

        video.onerror = () => {
          clearTimeout(timeout);
          reject(new Error('Video element error'));
        };
      });

      if (mountedRef.current) {
        setIsStreaming(true);
        setRetryCount(0);
        setError('');

        // **Keep-alive mechanism to prevent auto-pause**
        keepAliveRef.current = setInterval(() => {
          if (mountedRef.current && video.paused && streamRef.current?.active) {
            console.log('🔄 Re-activating paused video');
            video.play().catch(console.warn);
          }
        }, 4000);
      }

    } catch (err: any) {
      if (!mountedRef.current) return;

      console.error('❌ Camera error:', err);
      let errorMessage = 'Camera access failed';

      if (err.name === 'NotAllowedError') {
        errorMessage = '🚫 Camera permission denied. Please allow camera access.';
      } else if (err.name === 'NotFoundError') {
        errorMessage = '📷 No camera device found.';
      } else if (err.name === 'NotReadableError') {
        errorMessage = '🔒 Camera is being used by another application.';
      } else if (err.name === 'SecurityError') {
        errorMessage = '🔐 Camera blocked by security policy. Use HTTPS.';
      } else {
        errorMessage = `❌ ${err.message}`;
      }

      setError(errorMessage);
      setIsStreaming(false);
      setRetryCount(prev => prev + 1);

      // **Auto-retry with exponential backoff (max 3 attempts)**
      if (retryCount < 3 && mountedRef.current) {
        const retryDelay = Math.min(1000 * Math.pow(2, retryCount), 5000);
        console.log(`🔄 Auto-retry in ${retryDelay}ms (${retryCount + 1}/3)`);
        
        setTimeout(() => {
          if (mountedRef.current) {
            startCamera();
          }
        }, retryDelay);
      }

    } finally {
      if (mountedRef.current) {
        setIsLoading(false);
      }
      isRequestingRef.current = false;
    }
  }, [cleanupStream, retryCount]);

  const stopCamera = useCallback(() => {
    console.log('🛑 Manually stopping camera');
    cleanupStream();
    setIsStreaming(false);
    setIsLoading(false);
  }, [cleanupStream]);

  const retryCamera = useCallback(() => {
    if (isRequestingRef.current) {
      console.log('⏳ Retry blocked - request in progress');
      return;
    }
    
    console.log('🔄 Manual retry requested');
    stopCamera();
    setRetryCount(0);
    
    setTimeout(() => {
      if (mountedRef.current) {
        startCamera();
      }
    }, 800);
  }, [startCamera, stopCamera]);

  const toggleFullscreen = useCallback(() => {
    setIsFullscreen(prev => !prev);
  }, []);

  // **Component lifecycle management**
  useEffect(() => {
    mountedRef.current = true;
    
    const initTimer = setTimeout(() => {
      if (mountedRef.current) {
        startCamera();
      }
    }, 300);

    return () => {
      console.log('🏗️ WebcamComponent unmounting');
      mountedRef.current = false;
      clearTimeout(initTimer);
      cleanupStream();
      setIsStreaming(false);
      setIsLoading(false);
    };
  }, [startCamera, cleanupStream]);

  // **Fullscreen keyboard handler**
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isFullscreen) {
        setIsFullscreen(false);
      }
    };

    if (isFullscreen) {
      document.addEventListener('keydown', handleKeyDown);
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = 'auto';
    }

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = 'auto';
    };
  }, [isFullscreen]);

  // **Page visibility handling to prevent resource waste**
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.hidden && isStreaming) {
        console.log('📱 Page hidden, pausing video');
        videoRef.current?.pause();
      } else if (!document.hidden && isStreaming && streamRef.current?.active) {
        console.log('📱 Page visible, resuming video');
        videoRef.current?.play().catch(console.warn);
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [isStreaming]);

  return (
    <>
      {/* Normal View */}
      <div className={`space-y-2 ${isFullscreen ? 'hidden' : 'block'}`}>
        {/* Status Bar */}
        <div className="flex items-center justify-between mb-2">
          <div className={`flex items-center space-x-2 ${
            isStreaming ? 'text-green-400' : 
            isLoading ? 'text-yellow-400' : 
            'text-red-400'
          }`}>
            <div className={`w-2 h-2 rounded-full ${
              isStreaming ? 'bg-green-400 animate-pulse' : 
              isLoading ? 'bg-yellow-400 animate-pulse' : 
              'bg-red-400'
            }`}></div>
            <span className="text-xs font-mono font-bold">
              {isStreaming ? 'LIVE' : isLoading ? 'CONNECTING' : 'OFFLINE'}
            </span>
            {retryCount > 0 && (
              <span className="text-xs text-white/50">
                ({retryCount}/3)
              </span>
            )}
          </div>
          
          <div className="flex items-center space-x-1">
            {isStreaming && (
              <button
                onClick={toggleFullscreen}
                className="text-cyan-400 hover:text-cyan-300 p-1 border border-cyan-400/30 rounded hover:border-cyan-400/60 transition-all duration-300"
                title="Fullscreen"
              >
                <Maximize2 className="w-3 h-3" />
              </button>
            )}
            
            <button
              onClick={retryCamera}
              disabled={isLoading || isRequestingRef.current}
              className="text-cyan-400 hover:text-cyan-300 text-xs px-2 py-1 border border-cyan-400/30 rounded hover:border-cyan-400/60 transition-all duration-300 disabled:opacity-50 flex items-center space-x-1"
            >
              {isLoading ? (
                <>
                  <RefreshCw className="w-3 h-3 animate-spin" />
                  <span>Starting...</span>
                </>
              ) : (
                <span>Retry</span>
              )}
            </button>
          </div>
        </div>

        {/* Video Container */}
        <div className="relative w-full h-32 bg-black/90 rounded-lg border-2 border-cyan-400/50 overflow-hidden">
          {/* Video Element */}
          <video
            ref={videoRef}
            autoPlay
            muted
            playsInline
            className={`w-full h-full object-cover transition-opacity duration-300 ${
              isStreaming ? 'opacity-100' : 'opacity-0'
            }`}
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              backgroundColor: '#000'
            }}
          />
          
          {/* Holographic Overlay */}
          {isStreaming && (
            <div className="absolute inset-0 pointer-events-none">
              {/* Corner brackets */}
              <div className="absolute top-2 left-2 w-4 h-4 border-l-2 border-t-2 border-cyan-400/80"></div>
              <div className="absolute top-2 right-2 w-4 h-4 border-r-2 border-t-2 border-cyan-400/80"></div>
              <div className="absolute bottom-2 left-2 w-4 h-4 border-l-2 border-b-2 border-cyan-400/80"></div>
              <div className="absolute bottom-2 right-2 w-4 h-4 border-r-2 border-b-2 border-cyan-400/80"></div>
              
              {/* Live indicator */}
              <div className="absolute top-2 left-2 bg-black/80 rounded px-2 py-1">
                <div className="flex items-center space-x-1">
                  <div className="w-1.5 h-1.5 bg-red-500 rounded-full animate-pulse"></div>
                  <span className="text-red-500 text-xs font-mono font-bold">LIVE</span>
                </div>
              </div>
            </div>
          )}
          
          {/* Status Overlay */}
          {!isStreaming && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/50">
              <div className="text-center p-3">
                {isLoading ? (
                  <>
                    <div className="animate-spin w-6 h-6 border-2 border-cyan-400 border-t-transparent rounded-full mx-auto mb-2"></div>
                    <p className="text-cyan-400 text-sm font-medium">
                      {retryCount > 0 ? `Retrying... (${retryCount}/3)` : 'Starting Camera...'}
                    </p>
                    <p className="text-cyan-400/70 text-xs mt-1">Please allow camera access</p>
                  </>
                ) : (
                  <>
                    <Camera className="w-8 h-8 text-cyan-400/50 mx-auto mb-2" />
                    <p className="text-cyan-400/70 text-sm mb-2">Camera Offline</p>
                    <button
                      onClick={retryCamera}
                      className="bg-cyan-500/20 hover:bg-cyan-500/40 text-cyan-400 px-3 py-1 rounded text-xs border border-cyan-400/30 hover:border-cyan-400/60 transition-all duration-300"
                    >
                      Start Camera
                    </button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Error Display */}
        {error && (
          <div className="bg-red-500/20 border border-red-400/50 rounded px-3 py-2">
            <div className="flex items-start space-x-2">
              <AlertTriangle className="w-4 h-4 text-red-400 mt-0.5 flex-shrink-0" />
              <div>
                <div className="text-red-400/90 text-xs">{error}</div>
                {retryCount >= 3 && (
                  <div className="text-yellow-400/80 text-xs mt-1">
                    💡 Max retries reached. Try refreshing the page or checking permissions.
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Fullscreen Mode */}
      {isFullscreen && (
        <div className="fixed inset-0 z-[9999] bg-black">
          <div className="absolute top-4 right-4 z-[10000]">
            <button
              onClick={toggleFullscreen}
              className="bg-black/80 text-white p-4 rounded-lg border border-white/30"
            >
              <Minimize2 className="w-6 h-6" />
            </button>
          </div>
          <video
            ref={videoRef}
            autoPlay
            muted
            playsInline
            className="w-full h-full object-cover"
          />
        </div>
      )}
    </>
  );
};

export default WebcamComponent;
