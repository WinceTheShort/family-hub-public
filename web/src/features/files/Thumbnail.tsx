/*
 * THE SMALL PICTURE ON AN IMAGE'S ROW: HOW IT LOOKS
 *
 * It takes the icon's place. The icon shows until the picture has arrived, and
 * stays if there's none to be had.
 *
 * The server's pictures are up to 320 pixels, and keep their shape. Here they're
 * cut to a square.
 */
import { useState, type ReactNode } from 'react';
import { Box } from '@mui/material';

/** The side of the square. Wide enough rows and icons follow it. */
export const THUMBNAIL_SIZE = 40;
/** How round its corners are, in pixels. 0 is square. */
const CORNER_RADIUS = 4;

export default function Thumbnail({
  src,
  icon,
}: {
  /** Give this component a `key` of the same, so a new picture starts afresh. */
  src: string;
  icon: ReactNode;
}) {
  const [state, setState] = useState<'loading' | 'shown' | 'failed'>('loading');

  return (
    <Box
      component="span"
      sx={{
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: THUMBNAIL_SIZE,
        height: THUMBNAIL_SIZE,
      }}
    >
      {/* Gone once the picture is there, or it'd show through a see-through one. */}
      {state !== 'shown' && icon}
      {state !== 'failed' && (
        <Box
          component="img"
          src={src}
          // Only decoration: the file's name is next to it.
          alt=""
          // Fetched only when the row gets near the screen.
          loading="lazy"
          decoding="async"
          draggable={false}
          onLoad={() => setState('shown')}
          onError={() => setState('failed')}
          sx={{
            position: 'absolute',
            inset: 0,
            width: 1,
            height: 1,
            objectFit: 'cover',
            borderRadius: `${CORNER_RADIUS}px`,
            // Not `display: none`, which would keep it from ever being fetched.
            opacity: state === 'shown' ? 1 : 0,
          }}
        />
      )}
    </Box>
  );
}
