'use client';

interface ToastProps {
    message: string;
    tone?: 'success' | 'error';
    onClose?: () => void;
}

export default function Toast({ message, tone = 'success', onClose }: ToastProps) {
    return (
        <div className={`toast ${tone === 'success' ? 'toast-success' : 'toast-error'}`} role="status" aria-live="polite">
            <span>{message}</span>
            {onClose ? (
                <button type="button" className="toast-close" onClick={onClose} aria-label="Close notification">
                    ×
                </button>
            ) : null}
        </div>
    );
}
