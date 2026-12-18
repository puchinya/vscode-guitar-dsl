export interface InspectorPropertyObservation {
  uri?: string;
  version: number;
  selected?: string | null;
  visible: boolean;
  enabled: boolean;
  value: string | null;
}

/** A mounted input may still belong to a hidden tab or an older host snapshot. */
export function inspectorPropertyReady(
  observation: InspectorPropertyObservation, uri: string, version: number, value: string
): boolean {
  return observation.uri === uri && observation.version === version
    && observation.selected === 'true' && observation.visible && observation.enabled && observation.value === value;
}
