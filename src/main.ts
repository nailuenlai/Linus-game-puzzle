import './styles/main.css';
import { PuzzleApp } from './app';

async function bootstrap(): Promise<void> {
  const app = new PuzzleApp();
  await app.init();
}

void bootstrap();
