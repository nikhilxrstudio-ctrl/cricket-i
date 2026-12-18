import React from 'react';

export function LoadingState({ label = 'Loading data from database...' }: { label?: string }) {
  return <div className="p-6 text-sm text-gray-600 border border-gray-200 bg-white rounded">{label}</div>;
}

export function ErrorState({ message }: { message: string }) {
  return (
    <div className="p-4 text-sm text-red-700 border border-red-300 bg-red-50 rounded">
      <strong>Error:</strong> {message}
    </div>
  );
}

export function EmptyState({ message = 'No records found for the selected filters.' }: { message?: string }) {
  return <div className="p-6 text-sm text-gray-500 border border-gray-200 bg-white rounded">{message}</div>;
}

export function StatCard({ label, value, sub }: { label: string; value: string | number | null | undefined; sub?: string }) {
  return (
    <div className="bg-white border border-gray-200 rounded p-4">
      <div className="text-xs uppercase tracking-wide text-gray-500">{label}</div>
      <div className="text-2xl font-semibold text-gray-900 mt-1">{value ?? 'N/A'}</div>
      {sub && <div className="text-xs text-gray-500 mt-1">{sub}</div>}
    </div>
  );
}
