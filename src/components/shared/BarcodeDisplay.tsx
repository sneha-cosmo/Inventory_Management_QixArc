import React from 'react';

export function BarcodeDisplay({ value }: { value: string }) {
  if (value === 'N/A') return <span className="text-[10px] text-gray-400 italic">No Barcode</span>;

  return (
    <div className="flex flex-col gap-0.5 group cursor-pointer" title={`Barcode: ${value}`}>
      <div className="flex gap-[1px] h-3 bg-white px-1 py-0.5 rounded-sm overflow-hidden group-hover:h-5 transition-all">
        {value.split('').map((char, i) => (
          <div
            key={i}
            className="bg-black"
            style={{
              width: (parseInt(char, 10) % 3 + 1) + 'px',
              opacity: (i % 2 === 0 ? 1 : 0.4)
            }}
          />
        ))}
      </div>
      <span className="text-[9px] font-mono text-gray-400 group-hover:text-indigo-600 transition-colors uppercase">{value}</span>
    </div>
  );
}
