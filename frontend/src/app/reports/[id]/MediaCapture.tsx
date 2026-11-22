// reports/[id]/MediaCapture.tsx
"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type Mode = "voice" | "photo" | "video";

type Props = {
	disabled: boolean;
	onCapture: (files: File[]) => void;
};

const MODES: { id: Mode; label: string }[] = [
	{ id: "voice", label: "🎙 Voice note" },
	{ id: "photo", label: "📷 Take photo" },
	{ id: "video", label: "🎥 Record video" },
];

const pickMime = (candidates: string[]) =>
	candidates.find((type) => MediaRecorder.isTypeSupported(type)) ?? "";

const stamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");

const formatTime = (seconds: number) =>
	`${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;

export default function MediaCapture({ disabled, onCapture }: Props) {
	const [mode, setMode] = useState<Mode | null>(null);
	const [recording, setRecording] = useState(false);
	const [seconds, setSeconds] = useState(0);
	const [error, setError] = useState("");
	const [facing, setFacing] = useState<"environment" | "user">("environment");

	const videoRef = useRef<HTMLVideoElement>(null);
	const streamRef = useRef<MediaStream | null>(null);
	const recorderRef = useRef<MediaRecorder | null>(null);
	const chunksRef = useRef<Blob[]>([]);

	const stopStream = useCallback(() => {
		streamRef.current?.getTracks().forEach((track) => track.stop());
		streamRef.current = null;
	}, []);

	const close = useCallback(() => {
		if (recorderRef.current?.state === "recording") {
			recorderRef.current.onstop = null;
			recorderRef.current.stop();
		}

		recorderRef.current = null;
		stopStream();
		setRecording(false);
		setSeconds(0);
		setMode(null);
	}, [stopStream]);

	useEffect(() => () => stopStream(), [stopStream]);

	useEffect(() => {
		if (!recording) {
			return;
		}

		const timer = window.setInterval(() => setSeconds((s) => s + 1), 1000);
		return () => window.clearInterval(timer);
	}, [recording]);

	useEffect(() => {
		if (!mode) {
			return;
		}

		let cancelled = false;
		stopStream();
		setError("");

		if (!navigator.mediaDevices?.getUserMedia) {
			setError("This browser cannot access the camera or microphone here.");
			return;
		}

		const constraints: MediaStreamConstraints =
			mode === "voice"
				? { audio: true }
				: { video: { facingMode: facing }, audio: mode === "video" };

		navigator.mediaDevices
			.getUserMedia(constraints)
			.then((stream) => {
				if (cancelled) {
					stream.getTracks().forEach((track) => track.stop());
					return;
				}

				streamRef.current = stream;

				if (videoRef.current) {
					videoRef.current.srcObject = stream;
				}
			})
			.catch(() =>
				setError(
					"Permission denied or no device found. Allow access and retry.",
				),
			);

		return () => {
			cancelled = true;
		};
	}, [mode, facing, stopStream]);

	const takePhoto = () => {
		const video = videoRef.current;

		if (!video || !video.videoWidth) {
			return;
		}

		const canvas = document.createElement("canvas");
		canvas.width = video.videoWidth;
		canvas.height = video.videoHeight;
		canvas.getContext("2d")?.drawImage(video, 0, 0);

		canvas.toBlob(
			(blob) => {
				if (blob) {
					onCapture([
						new File([blob], `photo-${stamp()}.jpg`, { type: "image/jpeg" }),
					]);
				}
			},
			"image/jpeg",
			0.85,
		);
	};

	const startRecording = () => {
		const stream = streamRef.current;

		if (!stream || typeof MediaRecorder === "undefined") {
			setError("Recording is not supported in this browser.");
			return;
		}

		const isVideo = mode === "video";
		const mimeType = pickMime(
			isVideo
				? [
						"video/webm;codecs=vp9,opus",
						"video/webm;codecs=vp8,opus",
						"video/webm",
						"video/mp4",
					]
				: ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"],
		);

		const recorder = new MediaRecorder(
			stream,
			mimeType ? { mimeType } : undefined,
		);
		const base =
			mimeType.split(";")[0] || (isVideo ? "video/webm" : "audio/webm");
		const extension = base.split("/")[1] === "mp4" ? "mp4" : base.split("/")[1];

		chunksRef.current = [];
		recorder.ondataavailable = (event) => {
			if (event.data.size > 0) {
				chunksRef.current.push(event.data);
			}
		};
		recorder.onstop = () => {
			const blob = new Blob(chunksRef.current, { type: base });
			onCapture([
				new File(
					[blob],
					`${isVideo ? "video" : "voice"}-${stamp()}.${extension}`,
					{
						type: base,
					},
				),
			]);
			close();
		};

		recorderRef.current = recorder;
		recorder.start(1000);
		setSeconds(0);
		setRecording(true);
	};

	const stopRecording = () => recorderRef.current?.stop();

	if (!mode) {
		return (
			<div className="flex flex-wrap gap-2">
				{MODES.map((item) => (
					<button
						key={item.id}
						type="button"
						className="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
						disabled={disabled}
						onClick={() => setMode(item.id)}>
						{item.label}
					</button>
				))}
			</div>
		);
	}

	return (
		<div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
			{mode !== "voice" ? (
				<video
					ref={videoRef}
					className="max-h-96 w-full rounded-lg bg-black object-contain"
					autoPlay
					playsInline
					muted
				/>
			) : (
				<div className={`mx-auto flex h-24 w-24 items-center justify-center rounded-full text-4xl ${
					recording
						? "animate-pulse bg-red-100 text-red-700 ring-4 ring-red-200"
						: "bg-slate-200 text-slate-600"
				}`}>🎙</div>
			)}

			{error && <p className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>}

			{recording && (
				<p className="text-center text-sm font-semibold text-red-700">● REC {formatTime(seconds)}</p>
			)}

			<div className="flex flex-wrap gap-2">
				{mode === "photo" && (
					<button
						type="button"
						className="min-h-10 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
						disabled={disabled || !!error}
						onClick={takePhoto}>
						Capture
					</button>
				)}

				{mode !== "photo" && !recording && (
					<button
						type="button"
						className="min-h-10 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
						disabled={disabled || !!error}
						onClick={startRecording}>
						Start recording
					</button>
				)}

				{recording && (
					<button
						type="button"
						className="min-h-10 rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-red-800"
						onClick={stopRecording}>
						Stop &amp; save
					</button>
				)}

				{mode !== "voice" && !recording && (
					<button
						type="button"
						className="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
						onClick={() =>
							setFacing((f) => (f === "environment" ? "user" : "environment"))
						}>
						Flip camera
					</button>
				)}

				<button
					type="button"
					className="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
					onClick={close}>
					{mode === "photo" ? "Done" : "Cancel"}
				</button>
			</div>
		</div>
	);
}
