import {
  PHOTO_MAX_HINTS,
  RATING_EASY_MAX,
  RATING_HARD_MIN,
  RATING_MAX,
  RATING_MIN,
  RATING_STEP_CORRECT,
  RATING_STEP_CORRECT_HINT,
  RATING_STEP_WRONG,
} from "../config.ts";

import type { QuizMechanic } from "../quizzes/formats.ts";

export type DifficultyLevel = 1 | 2 | 3;

export type RatingStep = {
  ratingBefore: number;
  ratingAfter: number;
  delta: number;
};

export function clampRating(value: number): number {
  const clamped = Math.min(RATING_MAX, Math.max(RATING_MIN, value));
  // Округляем до десятых, чтобы избежать хвостов float вроде 2.4000000000000004.
  return Math.round(clamped * 10) / 10;
}

export function clampHints(hintsUsed: number): number {
  if (!Number.isFinite(hintsUsed)) return 0;
  return Math.min(PHOTO_MAX_HINTS, Math.max(0, Math.floor(hintsUsed)));
}

export function calculateNextRating(
  currentRating: number,
  isCorrect: boolean,
  hintsUsed: number,
): RatingStep {
  const ratingBefore = clampRating(currentRating);
  const rawDelta = !isCorrect
    ? RATING_STEP_WRONG
    : clampHints(hintsUsed) > 0
      ? RATING_STEP_CORRECT_HINT
      : RATING_STEP_CORRECT;
  const ratingAfter = clampRating(ratingBefore + rawDelta);
  const delta = Math.round((ratingAfter - ratingBefore) * 10) / 10;
  return { ratingBefore, ratingAfter, delta };
}

export function ratingToDifficulty(rating: number): DifficultyLevel {
  if (rating < RATING_EASY_MAX) return 1;
  if (rating >= RATING_HARD_MIN) return 3;
  return 2;
}

export function difficultyLabel(level: DifficultyLevel): string {
  if (level === 1) return "Лёгкий";
  if (level === 2) return "Средний";
  return "Сложный";
}

export function calculatePoints(
  mechanic: QuizMechanic,
  isCorrect: boolean,
  hintsUsed: number,
): number {
  if (!isCorrect) return 0;
  if (mechanic === "photo_blur") {
    return Math.max(1, 3 - clampHints(hintsUsed));
  }
  return 1;
}

export function pickNextQuestion<T extends { id: number; difficulty: number }>(
  unanswered: T[],
  rating: number,
): T | null {
  if (unanswered.length === 0) return null;
  const target = ratingToDifficulty(rating);
  const sorted = [...unanswered].sort((a, b) => {
    const distDiff = Math.abs(a.difficulty - target) - Math.abs(b.difficulty - target);
    if (distDiff !== 0) return distDiff;
    return a.id - b.id;
  });
  return sorted[0];
}