// Single checkpoint for rendering. Older names remain valid only on saved images.
export const artModel = 'Animagine XL 4.0'
export const defaultSteps = 28
export const imageSteps = value => Number.isInteger(value) ? Math.min(40, Math.max(8, value)) : defaultSteps
export const baseSide = 1024
