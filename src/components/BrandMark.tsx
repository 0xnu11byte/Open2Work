export function BrandMark({ size = 'md' }: { size?: 'sm' | 'md' }) {
  const circle = size === 'sm' ? 'h-7 w-7 text-[10px]' : 'h-8 w-8 text-[11px]';
  const text = size === 'sm' ? 'text-base' : 'text-[17px]';
  return (
    <span className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 select-none">
      <span
        className={`${circle} inline-flex items-center justify-center rounded-full bg-[#1ED760] font-display font-extrabold tracking-tight text-[#06130d]`}
        aria-hidden="true"
      >
        O2W
      </span>
      <span className={`${text} font-display font-bold tracking-tight text-white`}>
        Open2Work.ai
      </span>
    </span>
  );
}
