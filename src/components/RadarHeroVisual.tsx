import { useEffect, useState } from 'react';
import { motion } from 'motion/react';

interface DemoSignal {
  id: string;
  title: string;
  company: string;
  location: string;
  source: string;
  matchScore: number;
  cx: number;
  cy: number;
  accent: string;
}

const ILLUSTRATIVE_DEMO_SIGNALS: DemoSignal[] = [
  {
    id: 'demo-amazon',
    title: 'Software Development Engineer I',
    company: 'Amazon',
    location: 'Seattle, WA · Hybrid',
    source: 'Official Career Page',
    matchScore: 94,
    cx: 196,
    cy: 78,
    accent: '#22C55E',
  },
  {
    id: 'demo-microsoft',
    title: 'Security Engineer',
    company: 'Microsoft',
    location: 'Redmond, WA · Hybrid',
    source: 'Official Career Page',
    matchScore: 89,
    cx: 92,
    cy: 112,
    accent: '#3B82F6',
  },
  {
    id: 'demo-google',
    title: 'Backend Engineer',
    company: 'Google',
    location: 'Mountain View, CA · Onsite',
    source: 'Official Career Page',
    matchScore: 91,
    cx: 204,
    cy: 190,
    accent: '#8B5CF6',
  },
];

export function RadarHeroVisual() {
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % ILLUSTRATIVE_DEMO_SIGNALS.length);
    }, 2800);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="relative rounded-2xl border border-slate-700/60 bg-[#0d1720]/95 p-6 shadow-2xl shadow-black/40 backdrop-blur-sm">
      <div className="flex items-center justify-between pb-4 border-b border-slate-800">
        <div className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full bg-rose-500/80" aria-hidden="true" />
          <span className="h-2.5 w-2.5 rounded-full bg-amber-400/80" aria-hidden="true" />
          <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/80" aria-hidden="true" />
          <span className="ml-2 text-xs font-medium text-slate-300">Opportunity Signal Radar</span>
        </div>
        <span className="text-[11px] font-mono text-slate-400">
          Illustrative Demo Preview
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-12 gap-5 pt-5 items-center">
        {/* Animated Signal Radar */}
        <div className="sm:col-span-5 flex flex-col items-center">
          <svg
            viewBox="0 0 280 280"
            className="w-full max-w-[230px] h-auto"
            role="img"
            aria-label="Animated radar detecting illustrative job opportunity signals"
          >
            <defs>
              <radialGradient id="radarBg" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="rgba(30, 215, 96, 0.14)" />
                <stop offset="70%" stopColor="rgba(14, 24, 33, 0.65)" />
                <stop offset="100%" stopColor="rgba(8, 16, 22, 0.95)" />
              </radialGradient>
              <linearGradient id="sweepGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="rgba(34, 197, 94, 0)" />
                <stop offset="100%" stopColor="rgba(34, 197, 94, 0.42)" />
              </linearGradient>
            </defs>

            <circle cx="140" cy="140" r="126" fill="url(#radarBg)" stroke="rgba(148,163,184,0.22)" strokeWidth="1" />
            <circle cx="140" cy="140" r="92" fill="none" stroke="rgba(148,163,184,0.14)" strokeWidth="1" />
            <circle cx="140" cy="140" r="56" fill="none" stroke="rgba(148,163,184,0.14)" strokeWidth="1" />
            <circle cx="140" cy="140" r="22" fill="none" stroke="rgba(34,197,94,0.32)" strokeWidth="1" />

            <line x1="140" y1="14" x2="140" y2="266" stroke="rgba(148,163,184,0.12)" strokeWidth="1" />
            <line x1="14" y1="140" x2="266" y2="140" stroke="rgba(148,163,184,0.12)" strokeWidth="1" />

            {/* Rotating Sweep Beam */}
            <g className="animate-radar-sweep" style={{ transformOrigin: '140px 140px' }}>
              <path
                d="M140,140 L140,14 A126,126 0 0,1 236,60 Z"
                fill="url(#sweepGrad)"
              />
              <line x1="140" y1="140" x2="140" y2="14" stroke="#22C55E" strokeWidth="1.5" strokeOpacity="0.85" />
            </g>

            {/* Signal Blips */}
            {ILLUSTRATIVE_DEMO_SIGNALS.map((sig, idx) => {
              const isSelected = idx === activeIndex;
              return (
                <g key={sig.id}>
                  {isSelected && (
                    <circle
                      cx={sig.cx}
                      cy={sig.cy}
                      r="14"
                      fill="none"
                      stroke={sig.accent}
                      strokeOpacity="0.45"
                      strokeWidth="1.5"
                    />
                  )}
                  <circle
                    cx={sig.cx}
                    cy={sig.cy}
                    r={isSelected ? 5.5 : 4}
                    fill={sig.accent}
                  />
                </g>
              );
            })}

            <circle cx="140" cy="140" r="3.5" fill="#1ED760" />
          </svg>
          <p className="mt-2 text-center text-[11px] text-slate-400">
            Sample signal preview — not live openings
          </p>
        </div>

        {/* Sample Discovery Feed (Explicitly Labeled Demo Content) */}
        <div className="sm:col-span-7 flex flex-col divide-y divide-slate-800/80">
          {ILLUSTRATIVE_DEMO_SIGNALS.map((signal, idx) => {
            const isSelected = idx === activeIndex;
            return (
              <motion.button
                key={signal.id}
                type="button"
                onClick={() => setActiveIndex(idx)}
                initial={false}
                animate={{ opacity: isSelected ? 1 : 0.72 }}
                transition={{ duration: 0.18 }}
                className={`text-left py-3.5 px-3 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                  isSelected ? 'bg-slate-800/55' : 'hover:bg-slate-800/30'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white truncate">{signal.title}</p>
                    <p className="mt-1 text-xs text-slate-400">
                      <span className="text-slate-200 font-medium">{signal.company}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{signal.location}</span>
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500">
                      Illustrative Demo · {signal.source}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <span
                      className="font-mono text-sm font-semibold tabular-nums"
                      style={{ color: signal.accent }}
                    >
                      {signal.matchScore}%
                    </span>
                    <p className="text-[10px] text-slate-500">sample fit</p>
                  </div>
                </div>
              </motion.button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
