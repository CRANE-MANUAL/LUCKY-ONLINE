import React from 'react';

interface LogoProps {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export const LOGO_URL = '/assets/aistudio/file_00000000b7a492098953f7130da71ebc_474f1e97.png';

export function Logo({ size = 'md', className = '' }: LogoProps) {
  const dim =
    size === 'sm' ? 'w-9 h-9 rounded-lg' : size === 'lg' ? 'w-20 h-20 rounded-2xl' : 'w-11 h-11 rounded-xl';
  return (
    <img
      src={LOGO_URL}
      alt="LUCKY ONLINE"
      referrerPolicy="no-referrer"
      className={`${dim} object-cover bg-black shrink-0 ${className}`}
    />
  );
}
