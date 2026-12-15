import charactersJson from './characters.json';
import { CharacterDef } from './types';

export const CHARACTERS: CharacterDef[] = charactersJson as CharacterDef[];

export const DEFAULT_CHARACTER_ID = CHARACTERS[0].id;

export function getCharacterById(id?: string | null): CharacterDef {
  return CHARACTERS.find((c) => c.id === id) ?? CHARACTERS[0];
}
