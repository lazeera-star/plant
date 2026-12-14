import type { LightNeedLevel } from '../types.ts';

export interface HomeLocationPreset {
  name: string;
  typicalLight: LightNeedLevel;
  lightLabel: string;
  description: string;
}

export const HOME_LOCATION_PRESETS: HomeLocationPreset[] = [
  {
    name: 'Living Room Window',
    typicalLight: 'bright_indirect',
    lightLabel: 'Bright Indirect Light',
    description: 'Filtered daylight 1–2m from a sunny window without harsh midday scorch.',
  },
  {
    name: 'Balcony',
    typicalLight: 'bright_direct',
    lightLabel: 'Bright Direct Sun (4–6+ hrs)',
    description: 'Open airflow with direct morning or afternoon sun exposure.',
  },
  {
    name: 'Sunlit Terrace / Garden',
    typicalLight: 'bright_direct',
    lightLabel: 'Full Outdoor Sun',
    description: 'Direct outdoor sunlight, warm breeze, and rapid soil evaporation.',
  },
  {
    name: 'Near a Window',
    typicalLight: 'bright_indirect',
    lightLabel: 'Bright Filtered Daylight',
    description: 'Consistent morning or gentle east-facing light across most of the day.',
  },
  {
    name: 'Kitchen Sill',
    typicalLight: 'bright_indirect',
    lightLabel: 'Bright to Medium Light',
    description: 'Good window light plus higher warmth and humidity near sinks.',
  },
  {
    name: 'Bathroom (Bright)',
    typicalLight: 'medium',
    lightLabel: 'Medium Light · High Humidity',
    description: 'Soft frosted daylight paired with naturally elevated shower humidity.',
  },
  {
    name: 'Study / Home Office',
    typicalLight: 'medium',
    lightLabel: 'Medium Ambient Light',
    description: 'Indirect daylight from a side window, steady indoor temperatures.',
  },
  {
    name: 'Bedroom',
    typicalLight: 'low',
    lightLabel: 'Low to Medium Light',
    description: 'Gentle ambient light away from strong afternoon windows.',
  },
  {
    name: 'Hallway / Low-Light Corner',
    typicalLight: 'low',
    lightLabel: 'Low Indirect Light',
    description: 'Shaded interior spot with minimal direct sun rays.',
  },
];

export const LIGHT_LEVEL_LABELS: Record<LightNeedLevel, string> = {
  bright_direct: 'Bright Direct Sun',
  bright_indirect: 'Bright Indirect Light',
  medium: 'Medium Light',
  low: 'Low Light Tolerant',
};

export function inferLightNeedFromText(sunlightText: string): LightNeedLevel {
  const lower = (sunlightText || '').toLowerCase();
  if (lower.includes('full sun') || lower.includes('direct sun') || lower.includes('bright direct')) {
    return 'bright_direct';
  }
  if (lower.includes('low') || lower.includes('shade') && !lower.includes('partial')) {
    return 'low';
  }
  if (lower.includes('medium') || lower.includes('partial')) {
    return 'medium';
  }
  return 'bright_indirect';
}

const LIGHT_RANK: Record<LightNeedLevel, number> = {
  low: 1,
  medium: 2,
  bright_indirect: 3,
  bright_direct: 4,
};

export function evaluateLocationLightFit(
  locationName: string,
  plantLightNeed: LightNeedLevel,
  plantName?: string,
): {
  preset?: HomeLocationPreset;
  roomLightLabel: string;
  fitStatus: 'optimal' | 'acceptable' | 'mismatch';
  hintText: string;
} {
  const cleanLoc = (locationName || '').trim().toLowerCase();
  const matched =
    HOME_LOCATION_PRESETS.find((p) => p.name.toLowerCase() === cleanLoc) ||
    HOME_LOCATION_PRESETS.find((p) => cleanLoc.includes(p.name.toLowerCase()) || p.name.toLowerCase().includes(cleanLoc));

  const guessedLight: LightNeedLevel = matched
    ? matched.typicalLight
    : cleanLoc.includes('balcony') || cleanLoc.includes('terrace') || cleanLoc.includes('garden') || cleanLoc.includes('patio') || cleanLoc.includes('south')
    ? 'bright_direct'
    : cleanLoc.includes('window') || cleanLoc.includes('living') || cleanLoc.includes('kitchen')
    ? 'bright_indirect'
    : cleanLoc.includes('bed') || cleanLoc.includes('hall') || cleanLoc.includes('corner') || cleanLoc.includes('desk')
    ? 'low'
    : 'medium';

  const roomLightLabel = matched ? matched.lightLabel : LIGHT_LEVEL_LABELS[guessedLight];
  const diff = LIGHT_RANK[guessedLight] - LIGHT_RANK[plantLightNeed];
  const labelName = plantName || 'this species';

  if (diff === 0) {
    return {
      preset: matched,
      roomLightLabel,
      fitStatus: 'optimal',
      hintText: `Optimal light match — ${locationName || 'this spot'} (${roomLightLabel}) suits ${labelName}.`,
    };
  }

  // Low-light tolerant plants thrive in medium or bright_indirect too
  if (plantLightNeed === 'low' && (guessedLight === 'medium' || guessedLight === 'bright_indirect')) {
    return {
      preset: matched,
      roomLightLabel,
      fitStatus: 'optimal',
      hintText: `Great match — ${labelName} handles low light well and grows steadily in ${roomLightLabel.toLowerCase()}.`,
    };
  }

  if (Math.abs(diff) === 1) {
    if (diff < 0) {
      return {
        preset: matched,
        roomLightLabel,
        fitStatus: 'acceptable',
        hintText: `Slightly softer light than ideal — keep ${labelName} near the brightest window edge in ${locationName || 'this room'} and water carefully.`,
      };
    }
    return {
      preset: matched,
      roomLightLabel,
      fitStatus: 'acceptable',
      hintText: `Slightly brighter spot — filter harsh afternoon rays with a sheer curtain for ${labelName}.`,
    };
  }

  if (diff <= -2) {
    return {
      preset: matched,
      roomLightLabel,
      fitStatus: 'mismatch',
      hintText: `Too dim for ${labelName} (needs ${LIGHT_LEVEL_LABELS[plantLightNeed]}). Move closer to a sunny window/balcony or add a full-spectrum grow light.`,
    };
  }

  return {
    preset: matched,
    roomLightLabel,
    fitStatus: 'mismatch',
    hintText: `Strong direct sun risk — ${labelName} prefers ${LIGHT_LEVEL_LABELS[plantLightNeed]}; avoid scorching midday exposure on ${locationName || 'this spot'}.`,
  };
}
