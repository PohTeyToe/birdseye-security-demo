import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadDataset } from '../src/lib/data.ts';

export const dataPath = (name: string) => fileURLToPath(new URL(`../data/${name}`, import.meta.url));
const json = (name: string) => JSON.parse(readFileSync(dataPath(name), 'utf8'));

export const loadFromDisk = () =>
  loadDataset(readFileSync(dataPath('events.csv'), 'utf8'), json('contracts.json'), json('zoho-accounts.json'));
