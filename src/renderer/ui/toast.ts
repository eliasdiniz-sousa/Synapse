export function showToast(
  message: string,
  variant: 'info' | 'success' | 'error' = 'info'
): void {
  const layer = document.getElementById('toast-layer');
  if (!layer) return;

  const item = document.createElement('div');
  item.className = `toast-item ${
    variant === 'error'
      ? 'is-error'
      : variant === 'success'
        ? 'is-success'
        : ''
  }`.trim();
  item.textContent = message;
  layer.appendChild(item);

  setTimeout(() => {
    item.remove();
  }, 3400);
}
