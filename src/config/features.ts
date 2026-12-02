export const FEATURES = {
  gamificacao: false,
  comercial: false,
  dashboardCustomBuilder: false,
} as const;

export type FeatureKey = keyof typeof FEATURES;
