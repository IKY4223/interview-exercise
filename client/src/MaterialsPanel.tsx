import { useEffect, useState } from "react";
import { QuizzesSection } from "./QuizzesSection";
import {
  ApiError,
  getTopicMaterials,
  loadTopicImages,
  loadTopicText,
} from "./api";

const STAGE_LABELS: Record<string, string> = {
  text_loading: "загрузка текста",
  image_loading: "загрузка картинок",
  media: "загрузка медиа",
};

import type { Material, SkippedImages, Topic } from "./api";

type ErrorState = {
  message: string;
  stage?: string;
};

function toErrorState(error: unknown, fallbackStage?: string): ErrorState {
  if (error instanceof ApiError) {
    return { message: error.message, stage: error.stage ?? fallbackStage };
  }
  return {
    message: error instanceof Error ? error.message : String(error),
    stage: fallbackStage,
  };
}

function formatSkippedSummary(skipped: SkippedImages): string | null {
  const parts: string[] = [];
  if (skipped.notPhotoOrIcon > 0) parts.push(`не фото/иконки: ${skipped.notPhotoOrIcon}`);
  if (skipped.notOnCommons > 0) parts.push(`не на Commons: ${skipped.notOnCommons}`);
  if (skipped.tooSmall > 0) parts.push(`слишком маленькие: ${skipped.tooSmall}`);
  if (skipped.missingLicense > 0) parts.push(`без лицензии: ${skipped.missingLicense}`);
  if (skipped.missingAttribution > 0) {
    parts.push(`без автора или ссылки на лицензию: ${skipped.missingAttribution}`);
  }
  return parts.length > 0 ? parts.join(", ") : null;
}

function ImageCard({ image }: { image: Material }) {
  const [imgError, setImgError] = useState(false);
  const [retryKey, setRetryKey] = useState(0);

  return (
    <li className="image-card">
      <div className="image-frame">
        {!imgError && image.imageUrl ? (
          <img
            key={retryKey}
            src={image.imageUrl}
            alt={image.content ?? image.subjectTitle ?? `Картинка ${image.position}`}
            loading="lazy"
            onError={() => setImgError(true)}
          />
        ) : (
          <div className="image-error" role="alert">
            <p>
              <strong>Этап: {STAGE_LABELS.media}.</strong> Не удалось загрузить изображение.
            </p>
            <button
              onClick={() => {
                setImgError(false);
                setRetryKey((k) => k + 1);
              }}
            >
              Повторить
            </button>
          </div>
        )}
      </div>

      <div className="image-meta">
        <p className="image-heading">
          <span className="rank-badge">Картинка №{image.position}</span>
          {image.subjectTitle && <span className="muted-inline">Объект: {image.subjectTitle}</span>}
        </p>

        {image.content && <p className="image-caption">{image.content}</p>}

        <dl className="image-attribution">
          <div>
            <dt>Автор</dt>
            <dd>{image.author || "не указан (public domain)"}</dd>
          </div>
          <div>
            <dt>Лицензия</dt>
            <dd>
              {image.licenseUrl ? (
                <a href={image.licenseUrl} target="_blank" rel="noreferrer">
                  {image.license}
                </a>
              ) : (
                image.license
              )}
            </dd>
          </div>
        </dl>

        <div className="topic-links">
          <a href={image.sourceUrl} target="_blank" rel="noreferrer">
            Страница файла на Commons
          </a>
          {image.imageUrl && (
            <a href={image.imageUrl} target="_blank" rel="noreferrer">
              Открыть файл
            </a>
          )}
        </div>
      </div>
    </li>
  );
}

type MaterialsPanelProps = {
  topicId: number;
  onBack: () => void;
  onEditQuiz: (quizId: number) => void;
  onPlayQuiz: (quizId: number) => void;
};

export function MaterialsPanel({ topicId, onBack, onEditQuiz, onPlayQuiz }: MaterialsPanelProps) {
  const [topic, setTopic] = useState<Topic | null>(null);
  const [texts, setTexts] = useState<Material[]>([]);
  const [images, setImages] = useState<Material[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<ErrorState | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [loadingText, setLoadingText] = useState(false);
  const [textError, setTextError] = useState<ErrorState | null>(null);

  const [loadingImages, setLoadingImages] = useState(false);
  const [imageError, setImageError] = useState<ErrorState | null>(null);
  const [skippedImages, setSkippedImages] = useState<SkippedImages | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setTextError(null);
    setImageError(null);
    setSkippedImages(null);

    getTopicMaterials(topicId)
      .then((data) => {
        if (cancelled) return;
        setTopic(data.topic);
        setTexts(data.texts);
        setImages(data.images);
      })
      .catch((error) => {
        if (!cancelled) setLoadError(toErrorState(error));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [topicId, reloadTick]);

  async function handleLoadText() {
    setLoadingText(true);
    setTextError(null);
    try {
      const data = await loadTopicText(topicId);
      setTexts(data.texts);
    } catch (error) {
      setTextError(toErrorState(error, "text_loading"));
    } finally {
      setLoadingText(false);
    }
  }

  async function handleLoadImages() {
    setLoadingImages(true);
    setImageError(null);
    try {
      const data = await loadTopicImages(topicId);
      setImages(data.images);
      setSkippedImages(data.skipped);
    } catch (error) {
      setImageError(toErrorState(error, "image_loading"));
    } finally {
      setLoadingImages(false);
    }
  }

  async function handleLoadAll() {
    // Выполняем этапы последовательно и независимо: сбой одного не мешает загрузить другой.
    await handleLoadText();
    await handleLoadImages();
  }

  const busy = loadingText || loadingImages;
  const skippedSummary = skippedImages ? formatSkippedSummary(skippedImages) : null;

  return (
    <section className="panel" aria-labelledby="materials-heading">
      <div className="materials-topbar">
        <button className="back-btn" onClick={onBack}>
          ← К списку тем
        </button>
      </div>

      {loading && <p className="muted">Загружаю материалы темы…</p>}

      {!loading && loadError && (
        <div className="notice notice-error" role="alert">
          <p>{loadError.message}</p>
          <button onClick={() => setReloadTick((n) => n + 1)}>Повторить</button>
        </div>
      )}

      {!loading && !loadError && topic && (
        <>
          <div className="panel-header">
            <div>
              <div className="topic-title-row">
                <span className="rank-badge">№{topic.rank}</span>
                <h2 id="materials-heading">{topic.title}</h2>
                {topic.isDemo && <span className="demo-badge">Демо-снимок</span>}
              </div>
              <p className="muted">{topic.popularity.reason}</p>
              <div className="topic-links" style={{ marginTop: 8 }}>
                <a href={topic.url} target="_blank" rel="noreferrer">
                  Статья в Википедии
                </a>
                <a href={topic.statsUrl} target="_blank" rel="noreferrer">
                  Статистика за 7 дней
                </a>
              </div>
            </div>

            {!topic.isDemo && (
              <div className="materials-actions">
                <button className="btn-primary" onClick={handleLoadAll} disabled={busy}>
                  {busy ? "Загружаю…" : "Загрузить всё"}
                </button>
                <button onClick={handleLoadText} disabled={busy}>
                  {loadingText ? "Текст…" : "Обновить текст"}
                </button>
                <button onClick={handleLoadImages} disabled={busy}>
                  {loadingImages ? "Картинки…" : "Обновить картинки"}
                </button>
              </div>
            )}
          </div>

          {topic.isDemo && (
            <p className="notice notice-info">
              Это демо-снимок: его материалы сохранены как единый слепок и не перезаписываются с Википедии.
            </p>
          )}

          {/* Блок текстовых фрагментов */}
          <div className="section-block">
            <h3 className="section-title">Текстовые фрагменты ({texts.length})</h3>

            {textError && (
              <div className="notice notice-error" role="alert">
                <p>
                  {textError.stage && (
                    <strong>Этап: {STAGE_LABELS[textError.stage] ?? textError.stage}. </strong>
                  )}
                  {textError.message}
                </p>
                {!topic.isDemo && (
                  <button onClick={handleLoadText} disabled={busy}>
                    Повторить загрузку текста
                  </button>
                )}
              </div>
            )}

            {loadingText && <p className="muted">Загружаю и разбиваю статью на фрагменты…</p>}

            {!loadingText && texts.length === 0 && (
              <div className="empty-state">
                <p>Текстовые фрагменты ещё не загружены.</p>
                {!topic.isDemo && (
                  <p className="muted">Нажмите «Загрузить всё» или «Обновить текст».</p>
                )}
              </div>
            )}

            {texts.length > 0 && (
              <ol className="fragment-list">
                {texts.map((fragment) => (
                  <li key={fragment.id} className="fragment-card">
                    <div className="fragment-head">
                      <span className="rank-badge">Фрагмент №{fragment.position}</span>
                      <a href={fragment.sourceUrl} target="_blank" rel="noreferrer">
                        Источник
                      </a>
                    </div>
                    <p className="fragment-text">{fragment.content}</p>
                  </li>
                ))}
              </ol>
            )}
          </div>

          {/* Блок картинок Wikimedia Commons */}
          <div className="section-block">
            <h3 className="section-title">Картинки из Wikimedia Commons ({images.length})</h3>

            {skippedSummary && (
              <p className="skipped-summary">Отсеяно при проверке: {skippedSummary}.</p>
            )}

            {imageError && (
              <div className="notice notice-error" role="alert">
                <p>
                  {imageError.stage && (
                    <strong>Этап: {STAGE_LABELS[imageError.stage] ?? imageError.stage}. </strong>
                  )}
                  {imageError.message}
                </p>
                {!topic.isDemo && (
                  <button onClick={handleLoadImages} disabled={busy}>
                    Повторить загрузку картинок
                  </button>
                )}
              </div>
            )}

            {loadingImages && <p className="muted">Проверяю файлы статьи в Wikimedia Commons…</p>}

            {!loadingImages && images.length === 0 && (
              <div className="empty-state">
                <p>Подходящих картинок с Wikimedia Commons пока нет.</p>
                <p className="muted">
                  Используются только файлы с Commons с подтверждённой лицензией и автором
                  (для public domain автор и ссылка на лицензию необязательны).
                </p>
              </div>
            )}

            {images.length > 0 && (
              <ul className="image-grid">
                {images.map((image) => (
                  <ImageCard key={image.id} image={image} />
                ))}
              </ul>
            )}
	    <QuizzesSection
            topicId={topic.id}
            hasMaterials={texts.length > 0 || images.length > 0}
            isDemo={topic.isDemo}
            onEditQuiz={onEditQuiz}
            onPlayQuiz={onPlayQuiz}
          />
          </div>
        </>
      )}
    </section>
  );
}