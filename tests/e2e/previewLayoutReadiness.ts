export interface PracticeGuideLayoutObservation {
  viewportWidth: number;
  panelWidth: number;
  slotWidth: number;
  grid: number;
  cards: Array<{ width: number; svgWidth: number; grid: number }>;
}

/** Match the Vue panel's measured width to every rendered card and SVG. */
export function practiceGuideLayoutReady(
  observation: PracticeGuideLayoutObservation, viewportWidth: number, grid: number
): boolean {
  const { panelWidth, slotWidth, cards } = observation;
  const expectedSlot = Math.max(0, panelWidth - (panelWidth <= 480 ? 0 : panelWidth <= 600 ? 96 : 112)) / 4;
  return observation.viewportWidth === viewportWidth && panelWidth > 0 && observation.grid === grid
    && Math.abs(slotWidth - expectedSlot) <= 0.01 && cards.length === 4
    && cards.every(card => card.grid === grid && Math.abs(card.width - slotWidth) <= 0.05
      && Math.abs(card.svgWidth - slotWidth) <= 0.01);
}
