import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AttachmentFile } from '../api/contracts';
import { Icon } from './Icon';
import { ActionLink, Button } from './index';
import './attachments.css';

const attachmentUrl = (file: AttachmentFile) => '/api/files/' + file.id;
const isImage = (file: AttachmentFile) => file.preview ?? /\.(png|jpe?g|gif|webp|avif)$/i.test(file.name);

function AttachmentPreview({ file, onOpen }: { file: AttachmentFile; onOpen: () => void }) {
  const [failed, setFailed] = useState(false);
  const url = attachmentUrl(file);
  if (!isImage(file) || failed) {
    return (
      <a className="attachment-download" href={url} aria-label={'Скачать ' + file.name} title={file.name}>
        <span className="attachment-file-icon"><Icon name="file" size={32} /></span>
        <span className="attachment-name">{file.name}</span>
      </a>
    );
  }
  return (
    <figure className="attachment-preview">
      <button type="button" className="attachment-open" onClick={onOpen} aria-label={'Открыть изображение ' + file.name}>
        <img src={url + '?preview=1'} alt={file.name} loading="lazy" onError={() => setFailed(true)} />
      </button>
      <figcaption><a href={url} aria-label={'Скачать ' + file.name} title={file.name}>{file.name}</a></figcaption>
    </figure>
  );
}

function ImageViewer({ file, count, index, onMove, onClose }: {
  file: AttachmentFile;
  count: number;
  index: number;
  onMove: (index: number) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [failedId, setFailedId] = useState('');
  useEffect(() => {
    const node = dialog.current;
    const previous = document.activeElement;
    node?.showModal();
    return () => {
      node?.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll:true });
    };
  }, []);

  function move(offset: number) {
    const next = index + offset;
    if (next >= 0 && next < count) onMove(next);
  }

  return createPortal(
    <dialog ref={dialog} className="image-viewer" aria-labelledby={title}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault();
          event.stopPropagation();
          move(event.key === 'ArrowLeft' ? -1 : 1);
        }
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}>
      <div className="image-viewer-content">
        <header className="image-viewer-header">
          <strong id={title}>{file.name}</strong>
          <Button icon="close" iconOnly variant="quiet" aria-label="Закрыть изображение" onClick={onClose} />
        </header>
        <div className="image-viewer-stage" aria-live="polite">
          {failedId === file.id ? <p>Не удалось показать изображение.</p> : (
            <img key={file.id} src={attachmentUrl(file) + '?preview=1'} alt={file.name} onError={() => setFailedId(file.id)} />
          )}
        </div>
        <footer className="image-viewer-actions">
          {count > 1 && (
            <div className="image-viewer-pages">
              <Button icon="back" iconOnly aria-label="Предыдущее изображение" disabled={index === 0} onClick={() => move(-1)} />
              <span>{index + 1} / {count}</span>
              <Button icon="arrow" iconOnly aria-label="Следующее изображение" disabled={index === count - 1} onClick={() => move(1)} />
            </div>
          )}
          <ActionLink href={attachmentUrl(file)} icon="download" variant="secondary">Скачать</ActionLink>
        </footer>
      </div>
    </dialog>,
    document.body,
  );
}

export function AttachmentList({ files }: { files: AttachmentFile[] }) {
  const [active, setActive] = useState<string | null>(null);
  const images = files.filter(isImage);
  const index = images.findIndex(file => file.id === active);
  const file = images[index];
  return files.length > 0 && (
    <>
      <ul className="attachments" aria-label="Вложения">
        {files.map((file) => (
          <li key={file.id}><AttachmentPreview file={file} onOpen={() => setActive(file.id)} /></li>
        ))}
      </ul>
      {file && <ImageViewer file={file} count={images.length} index={index} onMove={next => setActive(images[next]?.id ?? null)}
        onClose={() => setActive(null)} />}
    </>
  );
}
