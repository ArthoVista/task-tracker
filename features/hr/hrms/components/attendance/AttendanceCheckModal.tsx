'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building,
  Camera,
  CheckCircle2,
  Loader2,
  MapPin,
  Navigation,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import { Modal } from '@/components/common/Modal';
import { useFaceApiModels } from '../../hooks/useFaceApiModels';
import { verifyGeofence } from '../../utils/haversine';
import { ClientAntiSpoofDetector } from '../../utils/antiSpoofing';
import { formatTimeHhMmInTimezone } from '../../utils/dateTime';
import type {
  AttendanceRecordDTO,
  HrmsPolicySettingsDTO,
  LivenessTelemetryInput,
} from '../../types';

interface AttendanceCheckModalProps {
  open: boolean;
  mode: 'check-in' | 'check-out';
  policy: HrmsPolicySettingsDTO | null;
  todayRecord: AttendanceRecordDTO | null;
  requireBiometricDescriptor: boolean;
  onClose: () => void;
  onVerified: (payload: {
    latitude: number | null;
    longitude: number | null;
    descriptor: number[] | null;
    livenessTelemetry?: LivenessTelemetryInput;
  }) => Promise<boolean>;
}

export function AttendanceCheckModal({
  open,
  mode,
  policy,
  todayRecord,
  requireBiometricDescriptor,
  onClose,
  onVerified,
}: AttendanceCheckModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const detectorRef = useRef<ClientAntiSpoofDetector>(new ClientAntiSpoofDetector());
  const autoSubmittedRef = useRef(false);
  const submittingRef = useRef(false);
  const watchIdRef = useRef<number | null>(null);
  const coordsRef = useRef<{ lat: number; lng: number } | null>(null);
  const withinRangeRef = useRef<boolean>(false);

  const onVerifiedRef = useRef(onVerified);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onVerifiedRef.current = onVerified;
    onCloseRef.current = onClose;
  }, [onVerified, onClose]);

  const { ensureModelsLoaded, detectSingleFace, loadingModels, modelError } =
    useFaceApiModels();

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [faceInView, setFaceInView] = useState(false);
  const [livenessVerified, setLivenessVerified] = useState(false);
  const [isSpoofAlert, setIsSpoofAlert] = useState(false);
  const [livenessMessage, setLivenessMessage] = useState(
    'Align your face inside the circle frame'
  );
  const [systemFeedback, setSystemFeedback] = useState(
    'Requesting location access & starting camera...'
  );
  const [progress, setProgress] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [cameraRestartNonce, setCameraRestartNonce] = useState(0);
  const [modalOpenedAtMs] = useState(() => Date.now());

  // GPS & Geofencing state
  const [gpsLoading, setGpsLoading] = useState(false);
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [accuracyMeters, setAccuracyMeters] = useState<number | null>(null);
  const [address, setAddress] = useState('');
  const [distanceMeters, setDistanceMeters] = useState<number | null>(null);
  const [withinRange, setWithinRange] = useState<boolean>(false);
  const [gpsError, setGpsError] = useState<string | null>(null);

  const enforceGeofence = policy?.enforceGeofence ?? true;
  const radiusMeters = policy?.geofenceRadiusMeters ?? 150;

  useEffect(() => {
    coordsRef.current = coords;
    withinRangeRef.current = enforceGeofence ? withinRange : true;
  }, [coords, withinRange, enforceGeofence]);

  const stopCameraTracks = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const stopCamera = useCallback(() => {
    stopCameraTracks();
    setCameraActive(false);
  }, [stopCameraTracks]);

  const stopGpsWatch = useCallback(() => {
    if (
      watchIdRef.current !== null &&
      typeof navigator !== 'undefined' &&
      navigator.geolocation
    ) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
  }, []);

  const resolveGps = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsError('Browser geolocation is not supported.');
      setGpsLoading(false);
      return;
    }

    stopGpsWatch();
    setGpsLoading(true);
    setGpsError(null);
    setSystemFeedback('Fetching fresh live GPS coordinates...');

    const applyPosition = (position: GeolocationPosition) => {
      const { latitude, longitude, accuracy } = position.coords;
      setCoords({ lat: latitude, lng: longitude });
      setAccuracyMeters(Math.round(accuracy || 0));
      setGpsLoading(false);

      const officeLat = policy?.officeLatitude ?? 28.612321;
      const officeLng = policy?.officeLongitude ?? 77.36582;
      const check = verifyGeofence({
        employeeLat: latitude,
        employeeLng: longitude,
        officeLat,
        officeLng,
        maxRadiusMeters: radiusMeters,
      });
      setDistanceMeters(check.distanceMeters);
      setWithinRange(check.withinGeofence);

      if (enforceGeofence && !check.withinGeofence) {
        setGpsError(
          `Outside ${radiusMeters}m office geofence (${check.distanceMeters}m away).`
        );
        setSystemFeedback(
          `Outside ${radiusMeters}m office zone (${check.distanceMeters}m away).`
        );
      } else {
        setGpsError(null);
        setSubmitError(null);
        autoSubmittedRef.current = false;
        setSystemFeedback(
          `Live GPS Verified (${check.distanceMeters}m from office). Look into camera to mark ${mode === 'check-in' ? 'Check-In' : 'Check-Out'}.`
        );
      }

      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 2500);
      fetch(
        `https://nominatim.openstreetmap.org/reverse?format=json&lat=${latitude}&lon=${longitude}`,
        {
          headers: { 'User-Agent': 'ArthoVistaAttendance/1.0' },
          signal: controller.signal,
        }
      )
        .then((res) => (res.ok ? res.json() : Promise.reject(new Error('geocode'))))
        .then((data: { display_name?: string }) => {
          window.clearTimeout(timeoutId);
          setAddress(
            data.display_name ||
              `${policy?.officeName ?? 'Office'} (${latitude.toFixed(5)}, ${longitude.toFixed(5)})`
          );
        })
        .catch(() => {
          window.clearTimeout(timeoutId);
          setAddress(
            `${policy?.officeName ?? 'Office Zone'} (${latitude.toFixed(5)}, ${longitude.toFixed(5)})`
          );
        });
    };

    const handleGpsError = (err: GeolocationPositionError) => {
      setGpsLoading(false);
      const msg =
        err.code === 1
          ? 'Location access denied. Please allow location permission in browser settings and click Refresh GPS.'
          : err.message || 'Unable to retrieve live GPS coordinates.';
      setGpsError(msg);
      setSystemFeedback('Location permission needed to verify live office coordinates.');
    };

    navigator.geolocation.getCurrentPosition(applyPosition, handleGpsError, {
      enableHighAccuracy: true,
      timeout: 10_000,
      maximumAge: 0,
    });

    watchIdRef.current = navigator.geolocation.watchPosition(
      applyPosition,
      () => {},
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 0 }
    );
  }, [
    policy?.officeLatitude,
    policy?.officeLongitude,
    policy?.officeName,
    radiusMeters,
    enforceGeofence,
    mode,
    stopGpsWatch,
  ]);

  const submitAttendance = useCallback(
    async (
      descriptor: number[] | null,
      telemetry?: LivenessTelemetryInput
    ) => {
      if (submittingRef.current) return;
      if (!coordsRef.current) {
        setSubmitError('Waiting for GPS coordinates. Please allow location access.');
        autoSubmittedRef.current = false;
        return;
      }
      if (enforceGeofence && !withinRangeRef.current) {
        setSubmitError(`You are outside the ${radiusMeters}m office geofence.`);
        autoSubmittedRef.current = false;
        return;
      }

      submittingRef.current = true;
      setSubmitting(true);
      setSubmitError(null);
      setSystemFeedback(
        mode === 'check-in' ? 'Recording Check-In...' : 'Recording Check-Out...'
      );

      const ok = await onVerifiedRef.current({
        latitude: coordsRef.current.lat,
        longitude: coordsRef.current.lng,
        descriptor,
        livenessTelemetry: telemetry,
      });

      submittingRef.current = false;
      setSubmitting(false);
      if (ok) {
        stopCamera();
        onCloseRef.current();
      } else {
        autoSubmittedRef.current = false;
        setLivenessVerified(false);
        detectorRef.current.reset();
        setSystemFeedback('Verification failed. Adjust position and retry.');
      }
    },
    [enforceGeofence, mode, radiusMeters, stopCamera]
  );

  const refreshCamera = useCallback(() => {
    stopCameraTracks();
    detectorRef.current.reset();
    autoSubmittedRef.current = false;
    setCameraError(null);
    setCameraActive(false);
    setIsSpoofAlert(false);
    setLivenessVerified(false);
    setProgress(0);
    setSubmitError(null);
    setSystemFeedback('Restarting camera feed...');
    setCameraRestartNonce((n) => n + 1);
  }, [stopCameraTracks]);

  useEffect(() => {
    if (!open) {
      stopCameraTracks();
      return;
    }

    let cancelled = false;
    let timerId: number | undefined;
    autoSubmittedRef.current = false;
    detectorRef.current.reset();

    // Prompt GPS + Webcam concurrently on open
    const gpsInitTimer = window.setTimeout(() => {
      if (!cancelled) resolveGps();
    }, 50);

    async function startCameraTerminal() {
      try {
        if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
          throw new Error('Webcam access is unavailable in this browser context.');
        }

        const [, stream] = await Promise.all([
          ensureModelsLoaded().catch(() => null),
          navigator.mediaDevices.getUserMedia({
            video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
            audio: false,
          }),
        ]);
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        setCameraError(null);
        setCameraActive(true);
        setProgress(10);

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        setLivenessMessage('Face detected — Position your face in the circle');

        const loop = async () => {
          if (cancelled || !videoRef.current) return;
          const video = videoRef.current;
          const canvas = canvasRef.current;

          try {
            const detection = await detectSingleFace(video);
            if (cancelled) return;

            if (canvas && video.videoWidth > 0 && video.videoHeight > 0) {
              if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
                canvas.width = video.videoWidth;
                canvas.height = video.videoHeight;
              }
              const ctx = canvas.getContext('2d');
              if (ctx) {
                ctx.clearRect(0, 0, canvas.width, canvas.height);
                if (detection?.landmarks68) {
                  const pts = detection.landmarks68;
                  ctx.fillStyle = autoSubmittedRef.current ? '#10b981' : '#38bdf8';
                  for (let i = 36; i <= 47; i += 1) {
                    const pt = pts[i];
                    if (pt) {
                      ctx.beginPath();
                      ctx.arc(pt.x, pt.y, 2.2, 0, 2 * Math.PI);
                      ctx.fill();
                    }
                  }
                }
              }
            }

            if (detection) {
              setFaceInView(true);
              const step = detectorRef.current.analyzeLandmarks(detection.landmarks68);
              setLivenessMessage(step.reason);
              setProgress(step.progress);

              if (step.challenge === 'SPOOF_LOCKED') {
                setIsSpoofAlert(true);
                setLivenessVerified(false);
                setSystemFeedback('Security Alert: Static photo or screen detected.');
                return;
              }

              setIsSpoofAlert(false);
              if (step.live) {
                setLivenessVerified(true);
                const telemetry = detectorRef.current.toTelemetry(detection.confidence);
                if (!autoSubmittedRef.current) {
                  autoSubmittedRef.current = true;
                  await submitAttendance(detection.descriptor, telemetry);
                  return;
                }
              }
            } else {
              setFaceInView(false);
              setIsSpoofAlert(false);
              setLivenessMessage('Align your face inside the circle frame');
            }
          } catch {
            // Ignore frame transient error while warming camera
          }

          if (!cancelled) {
            timerId = window.setTimeout(loop, 75);
          }
        };

        timerId = window.setTimeout(loop, 120);
      } catch (err) {
        if (!cancelled) {
          const msg =
            err instanceof DOMException && err.name === 'NotAllowedError'
              ? 'Camera permission denied. Please enable camera access in browser settings.'
              : err instanceof Error
                ? err.message
                : 'Webcam unavailable.';
          setCameraError(msg);
          setSystemFeedback('Camera unavailable — allow webcam permission to verify.');
        }
      }
    }

    void startCameraTerminal();

    return () => {
      cancelled = true;
      window.clearTimeout(gpsInitTimer);
      if (timerId) window.clearTimeout(timerId);
      stopGpsWatch();
      stopCameraTracks();
    };
  }, [open, cameraRestartNonce, detectSingleFace, ensureModelsLoaded, resolveGps, stopCameraTracks, stopGpsWatch, submitAttendance]);

  const gpsReady = Boolean(coords) && (!enforceGeofence || withinRange);
  const halfDayThreshold = policy?.halfDayHoursThreshold ?? 4;
  const elapsedHoursSinceCheckIn =
    mode === 'check-out' && todayRecord?.checkInTime
      ? Math.max(
          0,
          Number(
            ((modalOpenedAtMs - new Date(todayRecord.checkInTime).getTime()) / 3_600_000).toFixed(2)
          )
        )
      : null;

  return (
    <Modal
      open={open}
      onClose={() => {
        stopCamera();
        onCloseRef.current();
      }}
      title={mode === 'check-in' ? 'Mark Attendance — Check-In' : 'Mark Attendance — Check-Out'}
      subtitle={`Official Shift Start: ${policy?.shiftStartTime ?? '10:00'} (${policy?.timezone ?? 'Asia/Kolkata'}) · Grant Location & Camera access`}
      maxWidth="max-w-4xl"
    >
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="space-y-3 lg:col-span-7">
          {(submitError || modelError) && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{submitError || modelError}</span>
            </div>
          )}

          {elapsedHoursSinceCheckIn !== null &&
            elapsedHoursSinceCheckIn < halfDayThreshold && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <span>
                  <strong>Early Check-Out Notice:</strong> Only{' '}
                  <strong>{elapsedHoursSinceCheckIn}h</strong> elapsed since Check-In. Under
                  company policy, checking out before{' '}
                  <strong>{halfDayThreshold}h</strong> marks today&apos;s status as{' '}
                  <strong>ABSENT</strong> ({halfDayThreshold}h+ = Half Day,{' '}
                  {policy?.requiredDailyHours ?? 8}h = Full Day).
                </span>
              </div>
            )}

          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <div className="relative flex aspect-video items-center justify-center overflow-hidden bg-slate-950">
              <video
                ref={videoRef}
                muted
                playsInline
                className="h-full w-full -scale-x-100 object-cover"
              />
              <canvas
                ref={canvasRef}
                className="pointer-events-none absolute inset-0 h-full w-full -scale-x-100 object-cover"
              />

              {cameraActive && !cameraError && (
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <div
                    className={`flex h-48 w-48 flex-col items-center justify-center rounded-full border-2 border-dashed transition-all duration-300 sm:h-52 sm:w-52 ${
                      livenessVerified
                        ? 'scale-105 border-emerald-400 shadow-[0_0_25px_rgba(52,211,153,0.45)]'
                        : isSpoofAlert
                          ? 'scale-95 animate-pulse border-rose-500 shadow-[0_0_25px_rgba(244,63,94,0.5)]'
                          : faceInView
                            ? 'border-sky-400'
                            : 'border-rose-400/70'
                    }`}
                  >
                    {livenessVerified ? (
                      <ShieldCheck className="h-8 w-8 text-emerald-400" />
                    ) : isSpoofAlert ? (
                      <AlertTriangle className="h-8 w-8 text-rose-400" />
                    ) : (
                      <UserCheck className="h-6 w-6 text-white/60" />
                    )}
                  </div>

                  <div className="mt-3 flex items-center gap-2 rounded-full border border-slate-700 bg-slate-900/90 px-3.5 py-1 text-[11px] font-medium text-white shadow-lg backdrop-blur-sm">
                    {livenessVerified ? (
                      <>
                        <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
                        <span className="text-emerald-300">Face Verified — Saving...</span>
                      </>
                    ) : isSpoofAlert ? (
                      <>
                        <span className="h-2 w-2 animate-ping rounded-full bg-rose-500" />
                        <span className="text-rose-200">{livenessMessage}</span>
                      </>
                    ) : (
                      <>
                        <span className="h-2 w-2 animate-pulse rounded-full bg-sky-400" />
                        <span>
                          {loadingModels ? 'Loading camera AI...' : livenessMessage}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              )}

              {cameraError && (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-900/95 p-5 text-center text-white">
                  <Camera className="mb-2 h-8 w-8 text-rose-400" />
                  <p className="text-xs font-medium">{cameraError}</p>
                </div>
              )}

              {submitting && (
                <div className="absolute inset-0 flex items-center justify-center bg-slate-900/70 text-white backdrop-blur-xs">
                  <div className="flex items-center gap-2.5 rounded-xl border border-slate-700 bg-slate-800 px-5 py-3 text-xs font-semibold">
                    <Loader2 className="h-4 w-4 animate-spin text-[#635BDB]" />
                    <span>Saving {mode === 'check-in' ? 'Check-In' : 'Check-Out'}...</span>
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-3 border-t border-slate-100 bg-slate-50/60 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Terminal Status
                  </p>
                  <p className="truncate text-xs font-semibold text-slate-800">
                    {systemFeedback}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={refreshCamera}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <RefreshCw className="h-3.5 w-3.5 text-[#635BDB]" />
                    Refresh Camera
                  </button>
                  <button
                    type="button"
                    disabled={gpsLoading || submitting}
                    onClick={resolveGps}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    {gpsLoading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Navigation className="h-3.5 w-3.5 text-[#635BDB]" />
                    )}
                    Refresh GPS
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      stopCamera();
                      onCloseRef.current();
                    }}
                    className="inline-flex h-8 items-center rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Close Camera
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                  <div
                    className="h-full bg-[#635BDB] transition-all duration-300"
                    style={{ width: `${progress}%` }}
                  />
                </div>
                <div className="flex items-center justify-between rounded-xl border border-indigo-200/80 bg-indigo-50/70 px-3 py-2 text-[11px] font-medium text-indigo-900">
                  <span className="flex items-center gap-2">
                    <span className="h-2 w-2 animate-ping rounded-full bg-indigo-600" />
                    Auto-Verification active — Look at camera to mark{' '}
                    <strong>{mode === 'check-in' ? 'Check-In' : 'Check-Out'}</strong>
                  </span>
                  <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-semibold">
                    Hands-Free
                  </span>
                </div>
              </div>

              {!requireBiometricDescriptor && gpsReady && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void submitAttendance(null)}
                  className="w-full rounded-xl bg-[#635BDB] py-2 text-xs font-semibold text-white hover:bg-[#5249C9] disabled:opacity-50"
                >
                  {submitting
                    ? 'Saving...'
                    : mode === 'check-in'
                      ? 'Confirm Check-In Now (With Current GPS & Time)'
                      : 'Confirm Check-Out Now (With Current GPS & Time)'}
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="space-y-4 lg:col-span-5">
          <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
            <h3 className="border-b border-slate-100 pb-2 text-xs font-bold uppercase tracking-wide text-slate-800">
              Today&apos;s Log Details
            </h3>
            <div className="space-y-3 text-xs">
              <div className="flex items-start gap-2.5">
                <CheckCircle2
                  className={`mt-0.5 h-4 w-4 shrink-0 ${
                    todayRecord?.checkInTime ? 'text-emerald-600' : 'text-slate-300'
                  }`}
                />
                <div>
                  <div className="text-[11px] font-bold uppercase text-slate-500">
                    Check-In
                  </div>
                  <div className="font-semibold text-slate-800">
                    {todayRecord?.checkInTime
                      ? formatTimeHhMmInTimezone(
                          new Date(todayRecord.checkInTime),
                          policy?.timezone
                        )
                      : 'Pending Check-In'}
                  </div>
                </div>
              </div>
              <div className="flex items-start gap-2.5">
                <CheckCircle2
                  className={`mt-0.5 h-4 w-4 shrink-0 ${
                    todayRecord?.checkOutTime ? 'text-emerald-600' : 'text-slate-300'
                  }`}
                />
                <div>
                  <div className="text-[11px] font-bold uppercase text-slate-500">
                    Check-Out
                  </div>
                  <div className="font-semibold text-slate-800">
                    {todayRecord?.checkOutTime
                      ? formatTimeHhMmInTimezone(
                          new Date(todayRecord.checkOutTime),
                          policy?.timezone
                        )
                      : 'Pending Check-Out'}
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
            <h3 className="border-b border-slate-100 pb-2 text-xs font-bold uppercase tracking-wide text-slate-800">
              Location Geofencing
            </h3>

            {coords ? (
              <div className="space-y-3 text-xs">
                <div className="flex items-start gap-2">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-teal-600" />
                  <div>
                    <div className="font-semibold text-slate-800">
                      Resolved Live Coordinates
                    </div>
                    <p className="mt-0.5 font-mono text-[11px] text-slate-600">
                      {coords.lat.toFixed(6)}, {coords.lng.toFixed(6)}
                      {accuracyMeters !== null ? ` (±${accuracyMeters}m)` : ''}
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-2">
                  <Building className="mt-0.5 h-4 w-4 shrink-0 text-[#635BDB]" />
                  <div>
                    <div className="font-semibold text-slate-800">
                      Resolved Location Address
                    </div>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-slate-600">
                      {address || 'Resolving address...'}
                    </p>
                  </div>
                </div>

                <div
                  className={`space-y-1 rounded-xl border p-3 text-xs ${
                    withinRange || !enforceGeofence
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      : 'border-rose-200 bg-rose-50 text-rose-900'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">
                      Office Geofence (Radius {radiusMeters}m):
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        withinRange || !enforceGeofence
                          ? 'bg-emerald-200 text-emerald-900'
                          : 'bg-rose-200 text-rose-900'
                      }`}
                    >
                      {withinRange
                        ? `Within ${radiusMeters}m Range`
                        : enforceGeofence
                          ? `Outside ${radiusMeters}m`
                          : 'GPS Recorded'}
                    </span>
                  </div>
                  <div className="font-mono text-[11px]">
                    Distance from office:{' '}
                    <strong>
                      {distanceMeters !== null ? `${distanceMeters}m` : 'Calculating...'}
                    </strong>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-2 py-4 text-center text-xs text-slate-500">
                <Navigation
                  className={`mx-auto h-7 w-7 text-[#635BDB] ${
                    gpsLoading ? 'animate-bounce' : ''
                  }`}
                />
                <p className="font-semibold text-slate-700">
                  {gpsLoading
                    ? 'Waiting for browser location permission...'
                    : 'Location verification required.'}
                </p>
                {gpsError && (
                  <p className="text-[11px] text-rose-600">{gpsError}</p>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
