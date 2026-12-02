import React from 'react';
import type { AchievementDefinition } from '../../types';

interface AchievementCrestProps {
  tier: AchievementDefinition['tier'];
  category: AchievementDefinition['category'];
  unlocked: boolean;
}

export const AchievementCrest: React.FC<AchievementCrestProps> = ({
  tier,
  category,
  unlocked,
}) => {
  const stroke = !unlocked
    ? '#52525B'
    : tier === 'platina'
      ? '#38BDF8'
      : tier === 'ouro'
        ? '#E5C158'
        : '#CBD5E1';

  const fill = !unlocked
    ? 'rgba(113, 113, 122, 0.08)'
    : tier === 'platina'
      ? 'rgba(56, 189, 248, 0.14)'
      : tier === 'ouro'
        ? 'rgba(212, 175, 55, 0.16)'
        : 'rgba(203, 213, 225, 0.12)';

  return (
    <svg
      width="44"
      height="44"
      viewBox="0 0 44 44"
      className="shrink-0"
      aria-hidden="true"
    >
      {/* Precision Hexagonal Executive Frame */}
      <polygon
        points="22,3 38,12 38,32 22,41 6,32 6,12"
        fill={fill}
        stroke={stroke}
        strokeWidth="1.5"
      />
      <polygon
        points="22,7.5 34,14.5 34,29.5 22,36.5 10,29.5 10,14.5"
        fill="none"
        stroke={stroke}
        strokeOpacity="0.35"
        strokeWidth="1"
      />
      {category === 'comercial' && (
        <path
          d="M15 26L20 21L23.5 24.5L29 18M25 18H29V22"
          fill="none"
          stroke={stroke}
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      {category === 'atendimento' && (
        <path
          d="M22 14L28.5 17V22.5C28.5 26.5 25.8 29.2 22 30.5C18.2 29.2 15.5 26.5 15.5 22.5V17L22 14Z"
          fill="none"
          stroke={stroke}
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
      )}
      {category === 'disciplina' && (
        <path
          d="M22 14V22L27 25M22 12A10 10 0 1 0 32 22"
          fill="none"
          stroke={stroke}
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      {category === 'equipe' && (
        <g stroke={stroke} strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="22" cy="18" r="2.6" />
          <circle cx="16.2" cy="21" r="2" />
          <circle cx="27.8" cy="21" r="2" />
          <path d="M17.5 27.5C18.3 25.4 20 24.2 22 24.2C24 24.2 25.7 25.4 26.5 27.5" />
        </g>
      )}
    </svg>
  );
};
