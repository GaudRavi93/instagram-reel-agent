"use client";

import { useEffect, useRef, useState } from "react";
import { Bookmark, Camera, Heart, Home, MessageCircle, MoreHorizontal, Music2, Pause, Play, PlaySquare, PlusSquare, Search, Send } from "lucide-react";
import type { Project, TopicBoardRow } from "@/lib/supabase/types";
import { fmtNum } from "@/lib/analytics";
import { initials } from "@/lib/utils";

/**
 * Reel preview framed like the Instagram Reels screen of the Design canvas: status bar, "Reels" header,
 * the video full-bleed, the action rail (likes / comments / share / save), brand pill + hook, account
 * row with Follow, caption and audio line, bottom tab bar; play / pause + progress live under the phone.
 */
export function ReelPhone({ topic, project, likes, comments, expired = false }: { topic: TopicBoardRow; project: Pick<Project, "name" | "ig_username">; likes?: number | null; comments?: number | null; expired?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(0);
  const src = expired ? null : topic.video_url;
  const hook = topic.script?.hook ?? topic.title;
  const caption = (topic.caption_final ?? topic.script?.caption ?? "").trim();
  const handle = project.ig_username ?? "yourbrand";

  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    const onTime = () => setT(v.currentTime);
    const onMeta = () => setDur(v.duration || 0);
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    v.addEventListener("timeupdate", onTime);
    v.addEventListener("loadedmetadata", onMeta);
    v.addEventListener("play", onPlay);
    v.addEventListener("pause", onPause);
    v.addEventListener("ended", onPause);
    return () => {
      v.removeEventListener("timeupdate", onTime);
      v.removeEventListener("loadedmetadata", onMeta);
      v.removeEventListener("play", onPlay);
      v.removeEventListener("pause", onPause);
      v.removeEventListener("ended", onPause);
    };
  }, [src]);

  const toggle = () => {
    const v = ref.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => undefined);
    else v.pause();
  };
  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const v = ref.current;
    if (!v || !dur) return;
    const r = e.currentTarget.getBoundingClientRect();
    v.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * dur;
  };
  const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

  return (
    <div className="flex w-full max-w-[300px] flex-col items-center gap-3">
      <div className="relative w-full overflow-hidden rounded-[36px] border-[6px] border-[#1c1c1e] bg-[#0b0f17] text-white shadow-[0_12px_32px_rgba(0,0,0,0.35)]">
        <div className="relative aspect-[9/19.5] w-full">
          {/* video / placeholder */}
          {src ? (
            <video ref={ref} src={src} poster={topic.cover_url ?? undefined} playsInline preload="metadata" onClick={toggle} className="absolute inset-0 h-full w-full cursor-pointer object-cover" />
          ) : (
            <div className="absolute inset-0 flex items-center justify-center px-6 text-center text-xs text-white/50">{expired ? "Video deleted after 7 days" : "No video yet"}</div>
          )}
          {/* gradients so overlays stay legible */}
          <div className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-black/60 to-transparent" />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-56 bg-gradient-to-t from-black/85 via-black/40 to-transparent" />

          {/* status bar + header */}
          <div className="pointer-events-none absolute inset-x-0 top-0 px-4 pt-3 text-[12px] font-semibold">
            <div className="flex items-center justify-between">
              <span>9:41</span>
              <span className="flex items-center gap-1" aria-hidden="true">
                <span className="h-2.5 w-4 rounded-[3px] border border-white/80" />
              </span>
            </div>
            <div className="mt-2 flex items-center justify-between">
              <span className="text-[18px] font-bold">Reels</span>
              <Camera size={20} />
            </div>
          </div>

          {/* action rail */}
          <div className="pointer-events-none absolute bottom-[92px] right-3 flex flex-col items-center gap-4 text-[11px]">
            <span className="flex flex-col items-center gap-0.5"><Heart size={26} />{fmtNum(likes ?? 0)}</span>
            <span className="flex flex-col items-center gap-0.5"><MessageCircle size={26} />{fmtNum(comments ?? 0)}</span>
            <Send size={24} />
            <Bookmark size={24} />
            <MoreHorizontal size={22} />
            <span className="mt-1 h-7 w-7 rounded-md border-2 border-white bg-[#1677ff]" aria-hidden="true" />
          </div>

          {/* brand pill, hook, account, caption, audio */}
          <div className="pointer-events-none absolute bottom-[60px] left-3 right-16 flex flex-col gap-2">
            <span className="w-fit rounded-md bg-[#1677ff] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide">{project.name}</span>
            <p className="line-clamp-3 text-[20px] font-extrabold leading-[1.15] drop-shadow">{hook}</p>
            <div className="mt-1 flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-[10px] font-bold text-[#101828]">{initials(project.name) || "IG"}</span>
              <span className="text-[13px] font-semibold">{handle}</span>
              <span className="rounded-md border border-white/80 px-2 py-0.5 text-[11px] font-semibold">Follow</span>
            </div>
            {caption ? (
              <p className="line-clamp-2 text-[11.5px] leading-snug text-white/90">
                {caption} <span className="text-white/60">more</span>
              </p>
            ) : null}
            <span className="flex items-center gap-1.5 text-[11px] text-white/90">
              <Music2 size={12} /> {handle} · Original audio
            </span>
          </div>

          {/* bottom tab bar */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 flex h-[52px] items-center justify-around border-t border-white/10 bg-[#0b0f17] px-3">
            <Home size={22} />
            <Search size={22} />
            <PlusSquare size={22} />
            <PlaySquare size={22} />
            <span className="h-6 w-6 rounded-full bg-white" aria-hidden="true" />
          </div>
        </div>
      </div>

      {/* transport under the phone */}
      {src ? (
        <div className="flex w-full items-center gap-2 px-1 text-[11px] text-muted">
          <button type="button" onClick={toggle} aria-label={playing ? "Pause" : "Play"} className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-line-strong bg-card text-ink hover:border-primary hover:text-primary">
            {playing ? <Pause size={12} /> : <Play size={12} className="ml-0.5" />}
          </button>
          <div role="progressbar" aria-valuemin={0} aria-valuemax={dur || 0} aria-valuenow={t} onClick={seek} className="h-1.5 flex-1 cursor-pointer overflow-hidden rounded-full bg-line">
            <div className="h-full rounded-full bg-primary" style={{ width: dur ? `${(t / dur) * 100}%` : "0%" }} />
          </div>
          <span className="w-9 text-right tabular-nums">{mmss(dur ? dur - t : 0)}</span>
        </div>
      ) : null}
    </div>
  );
}
