import React from 'react';

export interface BotanicalAmbientBackgroundProps {
  theme: 'light' | 'dark';
}

interface FrondSvgProps {
  stemColor: string;
  leafColorA: string;
  leafColorB: string;
  className?: string;
}

function BotanicalFrondSvg({ stemColor, leafColorA, leafColorB, className = '' }: FrondSvgProps) {
  return (
    <svg
      viewBox="0 0 220 300"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}
    >
      <path
        d="M112 292 C104 226 118 158 106 86 C102 58 106 32 114 10"
        stroke={stemColor}
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      <path
        d="M108 232 C76 218 48 194 34 166 C66 168 92 188 108 216 Z"
        fill={leafColorA}
      />
      <path
        d="M111 206 C144 190 174 168 190 140 C156 144 130 166 112 192 Z"
        fill={leafColorB}
      />
      <path
        d="M110 156 C78 142 52 118 40 90 C70 94 94 114 110 140 Z"
        fill={leafColorB}
      />
      <path
        d="M109 128 C140 112 166 90 178 62 C146 68 124 88 109 114 Z"
        fill={leafColorA}
      />
      <path
        d="M107 78 C84 62 70 40 68 18 C92 28 104 48 108 68 Z"
        fill={leafColorA}
      />
      <path
        d="M112 52 C132 38 146 22 152 6 C132 14 118 28 111 46 Z"
        fill={leafColorB}
      />
    </svg>
  );
}

const AMBIENT_MOTES = [
  { id: 'm1', pos: 'top-[14%] left-[12%]', size: 'w-2 h-2', delay: '0s' },
  { id: 'm2', pos: 'top-[22%] right-[16%]', size: 'w-2.5 h-2.5', delay: '-4s' },
  { id: 'm3', pos: 'top-[48%] left-[7%] hidden sm:block', size: 'w-2 h-2', delay: '-8s' },
  { id: 'm4', pos: 'top-[58%] right-[10%] hidden sm:block', size: 'w-3 h-3', delay: '-11s' },
  { id: 'm5', pos: 'bottom-[24%] left-[18%]', size: 'w-2 h-2', delay: '-6s' },
  { id: 'm6', pos: 'bottom-[16%] right-[22%]', size: 'w-2.5 h-2.5', delay: '-14s' },
] as const;

export const BotanicalAmbientBackground: React.FC<BotanicalAmbientBackgroundProps> = React.memo(
  ({ theme }) => {
    const isDark = theme === 'dark';
    const stemColor = isDark ? '#325340' : '#7E977B';
    const leafColorA = isDark ? '#244131' : '#B4C8AF';
    const leafColorB = isDark ? '#2E523D' : '#99B394';

    return (
      <div
        data-testid="botanical-ambient-background"
        data-theme={theme}
        aria-hidden="true"
        className="fixed inset-0 z-0 pointer-events-none overflow-hidden select-none"
      >
        {/* Soft atmospheric botanical light washes */}
        <div
          className={`botanical-ambient-drift absolute -top-24 -right-20 w-72 h-72 sm:w-[440px] sm:h-[440px] rounded-full blur-3xl ${
            isDark
              ? 'bg-[radial-gradient(circle,rgba(53,92,69,0.22)_0%,rgba(17,23,20,0)_72%)]'
              : 'bg-[radial-gradient(circle,rgba(196,216,188,0.42)_0%,rgba(247,243,232,0)_72%)]'
          }`}
        />
        <div
          className={`botanical-ambient-drift absolute -bottom-28 -left-24 w-80 h-80 sm:w-[480px] sm:h-[480px] rounded-full blur-3xl ${
            isDark
              ? 'bg-[radial-gradient(circle,rgba(116,104,64,0.16)_0%,rgba(17,23,20,0)_72%)]'
              : 'bg-[radial-gradient(circle,rgba(232,216,174,0.34)_0%,rgba(247,243,232,0)_72%)]'
          }`}
          style={{ animationDelay: '-9s' }}
        />

        {/* Peripheral botanical fronds — framed at edges so cards & text remain crisp on 320px–1440px */}
        <div className="botanical-ambient-sway-a absolute -top-6 -right-10 sm:-right-6 w-36 sm:w-56 lg:w-72 opacity-20 dark:opacity-25">
          <BotanicalFrondSvg
            stemColor={stemColor}
            leafColorA={leafColorA}
            leafColorB={leafColorB}
            className="w-full h-auto rotate-[-148deg]"
          />
        </div>

        <div className="botanical-ambient-sway-b absolute -bottom-10 -left-10 sm:-left-6 w-40 sm:w-60 lg:w-76 opacity-20 dark:opacity-25">
          <BotanicalFrondSvg
            stemColor={stemColor}
            leafColorA={leafColorA}
            leafColorB={leafColorB}
            className="w-full h-auto rotate-[24deg]"
          />
        </div>

        <div className="botanical-ambient-sway-b hidden sm:block absolute top-[26%] -left-12 w-44 lg:w-56 opacity-15 dark:opacity-20">
          <BotanicalFrondSvg
            stemColor={stemColor}
            leafColorA={leafColorB}
            leafColorB={leafColorA}
            className="w-full h-auto rotate-[72deg]"
          />
        </div>

        <div className="botanical-ambient-sway-a hidden md:block absolute bottom-[18%] -right-10 w-44 lg:w-60 opacity-15 dark:opacity-20">
          <BotanicalFrondSvg
            stemColor={stemColor}
            leafColorA={leafColorB}
            leafColorB={leafColorA}
            className="w-full h-auto rotate-[-58deg]"
          />
        </div>

        {/* Gentle floating botanical pollen motes */}
        {AMBIENT_MOTES.map((mote) => (
          <span
            key={mote.id}
            style={{ animationDelay: mote.delay }}
            className={`botanical-ambient-drift absolute rounded-full ${mote.pos} ${mote.size} ${
              isDark ? 'bg-[#6F9A7E]/25' : 'bg-[#8EA98A]/30'
            }`}
          />
        ))}
      </div>
    );
  },
);

BotanicalAmbientBackground.displayName = 'BotanicalAmbientBackground';
