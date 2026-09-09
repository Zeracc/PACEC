import type { CSSProperties } from 'react';

import styles from './space.module.css';

export function SpaceBackground() {
  return (
    <div className={styles.space} aria-hidden="true">
      {Array.from({ length: 48 }, (_, index) => (
        <i
          key={index}
          style={
            {
              '--x': `${(index * 37.7) % 100}%`,
              '--size': `${index % 8 === 0 ? 8 : 1 + (index % 3)}px`,
              '--duration': `${22 + (index % 5) * 11}s`,
              '--delay': `${-index * 3.7}s`,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}
