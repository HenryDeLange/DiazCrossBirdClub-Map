import type { ReactElement } from 'react';
import styles from './LoadingOrError.module.css';

type Props = {
    error?: Error;
    onRetry?: () => void;
}

export function LoadingOrError({ error, onRetry }: Props): ReactElement {
    return (
        <main className={styles.loadingScreen}>
            <div className={styles.loadingContent} role={error ? 'alert' : 'status'} aria-live='polite'>
                <img className={styles.logo} src={`${import.meta.env.BASE_URL}LOGO.jpg`} alt='Diaz Cross Bird Club' />
                <h1 className={styles.message}>
                    {error ? 'The page could not be loaded.' : <>
                        Loading
                        <span className={styles.loadingDots} aria-hidden='true'>
                            <span>.</span>
                            <span>.</span>
                            <span>.</span>
                        </span>
                    </>}
                </h1>
                {error && <p className={styles.errorDetail}>Check your connection, then try loading the page again.</p>}
                {error && onRetry && <button type='button' className={styles.retryButton} onClick={onRetry}>Reload page</button>}
            </div>
        </main>
    );
}
