const TOKEN_PREFIX = "readback:crew:";

export function saveCrewToken(crewId: string, token: string): void {
  try {
    localStorage.setItem(`${TOKEN_PREFIX}${crewId}`, token);
  } catch {
    // Private mode can reject writes. The console still works for this tab
    // while the in-memory copy in the page survives.
  }
}

export function loadCrewToken(crewId: string): string | null {
  try {
    return localStorage.getItem(`${TOKEN_PREFIX}${crewId}`);
  } catch {
    return null;
  }
}

export function clearCrewToken(crewId: string): void {
  try {
    localStorage.removeItem(`${TOKEN_PREFIX}${crewId}`);
  } catch {
    // ignore
  }
}
