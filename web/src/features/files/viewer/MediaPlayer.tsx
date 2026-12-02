/*
 * THE VIDEO AND AUDIO PLAYER: Video.js 10 (https://videojs.org/docs)
 *
 * CHANGING ITS LOOK
 *   `playerStyle` below sets the settings that the ready-made design offers.
 *   Others it has: --media-accent-text-color, --media-border-color,
 *   --media-focus-ring-color, --media-object-fit (how a video fills the player,
 *   such as `cover`) and --media-object-position.
 *   Video.js says not to style the design's inner elements by their class
 *   names: they can change in any release.
 *
 *   Other ready-made designs are imported next to `VideoSkin` and `AudioSkin`,
 *   such as `NeutralVideoSkin` with '@videojs/react/video/neutral-skin.css'.
 *
 * MORE THAN THAT, such as adding or moving buttons, isn't possible with a
 * ready-made design. Video.js can copy a design's source code into the project,
 * to change as you like: https://videojs.org/docs/guides/installation/shadcn
 * (not tried here).
 *
 * The package is kept to bug-fix updates (`~10.7.0` in web/package.json). Look
 * at the player again after raising that.
 */
import type { CSSProperties, SyntheticEvent } from 'react';
import { useTheme } from '@mui/material';
import { Audio, AudioPlayer, AudioSkin } from '@videojs/react/audio';
import '@videojs/react/audio/skin.css';
import { Video, VideoPlayer, VideoSkin } from '@videojs/react/video';
import '@videojs/react/video/skin.css';

interface Props {
  kind: 'video' | 'audio';
  url: string;
  name: string;
  /** The browser couldn't load or decode the file. */
  onFail: () => void;
}

export default function MediaPlayer({ kind, url, name, onFail }: Props) {
  const theme = useTheme();
  const playerStyle = {
    // The progress bar and other highlights.
    '--media-accent-color': theme.palette.primary.main,
    '--media-border-radius': `${theme.shape.borderRadius}px`,
    '--media-font-family': theme.typography.fontFamily,
    // The size of the controls follows this (the usual is 16px).
    '--media-scale-unit': '16px',
  } as CSSProperties;

  function onError(event: SyntheticEvent<HTMLMediaElement>) {
    const { error } = event.currentTarget;
    // Loading that was stopped on purpose, as when closing, isn't a failure.
    if (error && error.code !== MediaError.MEDIA_ERR_ABORTED) onFail();
  }

  // The file's name is already shown above, by the viewer.
  if (kind === 'audio') {
    return (
      <AudioPlayer>
        <AudioSkin style={{ ...playerStyle, width: 'min(100%, 640px)' }}>
          <Audio
            src={url}
            preload="metadata"
            aria-label={name}
            onError={onError}
          />
        </AudioSkin>
      </AudioPlayer>
    );
  }

  return (
    <VideoPlayer>
      <VideoSkin style={{ ...playerStyle, width: '100%', height: '100%' }}>
        {/* `playsInline`: phones don't jump to full screen by themselves. */}
        <Video
          src={url}
          playsInline
          preload="metadata"
          aria-label={name}
          onError={onError}
        />
      </VideoSkin>
    </VideoPlayer>
  );
}
