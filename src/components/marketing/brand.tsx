import Image from 'next/image';

import { companyConfig } from '../../config/marketing';
import styles from './brand.module.css';

export function Brand() {
  return (
    <span className={styles.brand}>
      <Image
        className={styles.symbol}
        src="/images/brand/kavern-symbol.png"
        alt=""
        width={48}
        height={48}
        sizes="48px"
      />
      <span className={styles.name}>
        <strong>{companyConfig.brandName}</strong>
        <small>{companyConfig.brandDescriptor}</small>
      </span>
    </span>
  );
}
