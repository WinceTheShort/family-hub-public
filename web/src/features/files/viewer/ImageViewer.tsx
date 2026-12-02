/*
 * THE PHOTO VIEWER: yet-another-react-lightbox
 * (https://yet-another-react-lightbox.com/documentation)
 *
 * Swipe or use the arrows for the folder's other images, in the order of the
 * list; after the last comes the first. The Zoom plugin zooms by pinching,
 * double tapping or its buttons.
 *
 * Until a photo has arrived, its thumbnail is shown scaled up (`Preview`).
 *
 * KEEP THE FOCUS INSIDE: the arrow keys and Escape only work while it is. A
 * button that gets disabled loses it, so don't disable the buttons here. For
 * the same reason, `finite: true` isn't used: it disables Previous and Next at
 * the ends.
 * Other plugins, such as thumbnails or a slideshow, are added to `plugins`.
 * Its colors and sizes can be set with `styles`.
 */
import { useEffect, useRef, useState } from 'react';
import { Box, CircularProgress, IconButton, Typography } from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';
import Lightbox from 'yet-another-react-lightbox';
import Zoom from 'yet-another-react-lightbox/plugins/zoom';
import 'yet-another-react-lightbox/styles.css';
import type { FolderEntry, THUMBNAIL_PIXELS } from '@family-hub/shared';
import type { Folder } from '../useFolder';
import {
  useAskForLink,
  whyItFailed,
  type FileProblem,
  type LinkAnswer,
} from './useFileLink';

declare module 'yet-another-react-lightbox' {
  interface GenericSlide {
    /** The file's name. */
    name?: string;
    /** Its thumbnail, if it has one. */
    thumbnail?: string;
  }
}

// The longest side of the server's thumbnails. This stops compiling if the
// server's number changes.
const THUMBNAIL_SIDE: typeof THUMBNAIL_PIXELS = 320;

const PREVIEW_CLASS = 'photo-preview';
// The photo is in view: the library marks it as loading until then. These are
// its class names.
const PHOTO_SHOWN = '.yarl__slide_image:not(.yarl__slide_image_loading)';
// Keeps the white spinners visible on a bright preview.
const SPINNER_SHADOW = 'drop-shadow(0 0 3px black) drop-shadow(0 0 2px black)';
// The room the library leaves around a photo.
const SLIDE_PADDING = 'calc(var(--yarl__carousel_padding_px, 0) * 1px)';

interface Props {
  folder: Folder;
  /** The folder's images, in order. */
  images: Pick<FolderEntry, 'name' | 'thumbnail'>[];
  /** The one that's shown. */
  name: string;
  onShow: (name: string) => void;
  onClose: () => void;
  onDownload: (name: string) => void;
  isDownloading: (name: string) => boolean;
  text: {
    download: string;
    loading: string;
    problems: Record<FileProblem, string>;
  };
}

export default function ImageViewer(props: Props) {
  const { images, name, text } = props;
  const names = images.map((image) => image.name);
  const index = Math.max(0, names.indexOf(name));
  const { answers, loadFailed } = useImageLinks(props.folder, names, index);

  const slides = images.map(({ name: each, thumbnail }) => {
    const answer = answers[each];
    return {
      name: each,
      thumbnail,
      alt: each,
      // Empty until the address is known: then `render.slide` draws instead.
      src: answer && 'url' in answer ? answer.url : '',
    };
  });

  return (
    <Lightbox
      open
      close={props.onClose}
      index={index}
      slides={slides}
      on={{ view: ({ index: viewed }) => props.onShow(names[viewed]) }}
      plugins={[Zoom]}
      // One neighbour on each side is loaded ahead.
      carousel={{ preload: 1 }}
      // Below the app's messages, such as a failed download.
      styles={{ root: { '--yarl__portal_zindex': 1300 } }}
      toolbar={{
        buttons: [
          // Not disabled while busy: see "keep the focus inside" above. A
          // second click meanwhile does nothing anyway.
          <IconButton
            key="download"
            aria-label={text.download}
            aria-busy={props.isDownloading(name)}
            title={text.download}
            onClick={() => props.onDownload(name)}
            sx={{ color: 'common.white' }}
          >
            {props.isDownloading(name) ? (
              <CircularProgress size={24} color="inherit" />
            ) : (
              <DownloadIcon />
            )}
          </IconButton>,
          'close',
        ],
      }}
      render={{
        // The name of the picture, in the top left corner.
        controls: () => (
          <Typography
            noWrap
            sx={{
              position: 'absolute',
              top: 16,
              left: 16,
              right: 200,
              color: 'common.white',
              textShadow: '0 0 4px black',
              pointerEvents: 'none',
            }}
          >
            {name}
          </Typography>
        ),
        // Only for a picture that isn't there to be drawn.
        slide: ({ slide }) => {
          const answer = answers[slide.name ?? ''];
          if (answer && 'url' in answer) return undefined;
          return answer ? (
            <Typography role="alert" sx={{ color: 'common.white', p: 3 }}>
              {text.problems[answer.problem]}
            </Typography>
          ) : (
            // `relative` draws it on top of the preview.
            <CircularProgress
              aria-label={text.loading}
              sx={{
                position: 'relative',
                color: 'common.white',
                filter: SPINNER_SHADOW,
              }}
            />
          );
        },
        slideContainer: ({ slide, children }) => {
          const answer = answers[slide.name ?? ''];
          const failed = answer !== undefined && !('url' in answer);
          return (
            <Box
              sx={{
                display: 'contents',
                // Taken away the moment the photo shows, so that it can't be
                // seen through a see-through one.
                [`&:has(${PHOTO_SHOWN}) .${PREVIEW_CLASS}`]: {
                  display: 'none',
                },
                '& .yarl__slide_loading': { filter: SPINNER_SHADOW },
              }}
            >
              {/* First, so that the photo and the spinner are drawn over it. */}
              {slide.thumbnail && !failed && (
                <Preview key={slide.thumbnail} src={slide.thumbnail} />
              )}
              {/* A picture's failure doesn't travel up the page by itself, but
                  React lets it be caught on the way to the picture. The preview
                  is outside: its failure says nothing about the photo. */}
              <Box
                sx={{ display: 'contents' }}
                onErrorCapture={() => loadFailed(slide.name ?? '')}
              >
                {children}
              </Box>
            </Box>
          );
        },
      }}
    />
  );
}

/**
 * A photo's thumbnail, scaled up, to look at until the photo is there. It's
 * placed where the photo will be: it has the same shape. A see-through spinner
 * is drawn over it by the library.
 */
function Preview({ src }: { src: string }) {
  const [state, setState] = useState<'loading' | 'whole' | 'full' | 'failed'>(
    'loading',
  );
  if (state === 'failed') return null;

  const size = `calc(100% - 2 * ${SLIDE_PADDING})`;
  return (
    <Box
      component="img"
      className={PREVIEW_CLASS}
      src={src}
      alt=""
      draggable={false}
      onLoad={(event) => {
        const { naturalWidth, naturalHeight } = event.currentTarget;
        // Smaller than a thumbnail can be: this is the photo's real size, and
        // it mustn't be shown any bigger.
        const whole = Math.max(naturalWidth, naturalHeight) < THUMBNAIL_SIDE;
        setState(whole ? 'whole' : 'full');
      }}
      onError={() => setState('failed')}
      sx={{
        position: 'absolute',
        top: SLIDE_PADDING,
        left: SLIDE_PADDING,
        width: size,
        height: size,
        objectFit: state === 'whole' ? 'scale-down' : 'contain',
        opacity: state === 'loading' ? 0 : 1,
        pointerEvents: 'none',
      }}
    />
  );
}

/** Asks for the addresses of the image that's shown and of its neighbours. */
function useImageLinks(folder: Folder, names: string[], index: number) {
  const ask = useAskForLink(folder);
  const [answers, setAnswers] = useState<Record<string, LinkAnswer>>({});
  const asked = useRef(new Set<string>());
  // Around the ends: before the first comes the last.
  const nearby = JSON.stringify(
    [-1, 0, 1].map(
      (step) => names[(index + step + names.length) % names.length],
    ),
  );

  useEffect(() => {
    for (const name of JSON.parse(nearby) as string[]) {
      if (asked.current.has(name)) continue;
      asked.current.add(name);
      void ask(name).then((answer) => {
        if (answer) setAnswers((all) => ({ ...all, [name]: answer }));
      });
    }
  }, [ask, nearby]);

  function loadFailed(name: string) {
    void ask(name).then((answer) => {
      if (!answer) return;
      const problem = { problem: whyItFailed(answer) };
      setAnswers((all) => ({ ...all, [name]: problem }));
    });
  }

  return { answers, loadFailed };
}
