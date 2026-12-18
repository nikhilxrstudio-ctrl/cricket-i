import React, { useState } from 'react';

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function TeamLogo({
  name,
  logoUrl,
  size = 32,
}: {
  name: string;
  logoUrl?: string | null;
  size?: number;
}) {
  const [failed, setFailed] = useState(false);

  if (logoUrl && !failed) {
    return (
      <img
        src={logoUrl}
        alt={`${name} logo`}
        loading="lazy"
        onError={() => setFailed(true)}
        style={{ width: size, height: size }}
        className="object-contain rounded border border-gray-200 bg-white flex-shrink-0"
      />
    );
  }

  return (
    <div
      style={{ width: size, height: size }}
      className="rounded border border-gray-300 bg-gray-100 text-gray-700 font-semibold text-xs flex items-center justify-center flex-shrink-0"
      title={name}
    >
      {getInitials(name)}
    </div>
  );
}

export function PlayerAvatar({
  name,
  imageUrl,
  size = 36,
}: {
  name: string;
  imageUrl?: string | null;
  size?: number;
}) {
  const [failed, setFailed] = useState(false);

  if (imageUrl && !failed) {
    return (
      <img
        src={imageUrl}
        alt={name}
        loading="lazy"
        onError={() => setFailed(true)}
        style={{ width: size, height: size }}
        className="object-cover rounded-full border border-gray-200 bg-white flex-shrink-0"
      />
    );
  }

  return (
    <div
      style={{ width: size, height: size }}
      className="rounded-full border border-gray-300 bg-gray-100 text-gray-700 font-semibold text-xs flex items-center justify-center flex-shrink-0"
      title={name}
    >
      {getInitials(name)}
    </div>
  );
}
