export const animLen = (a) => (a.type === 'fade' ? a.inMs || 0 : a.type === 'shake' ? 1e9 : a.wobble ? 360 : a.ms);
