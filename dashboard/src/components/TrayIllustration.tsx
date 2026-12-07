import React, { useState } from 'react';
import { ITEMS, type ItemId, type NodeState, evaluateNode } from '../types';

interface TrayIllustrationProps {
  node: NodeState;
  interactive: boolean;
  onToggleSlot: (id: ItemId) => void;
}

const SLOT_COORDS: Record<ItemId, { x: number; y: number }> = {
  keys: { x: 86, y: 112 },
  wallet: { x: 158, y: 127 },
  keycard: { x: 230, y: 142 },
  phone: { x: 302, y: 157 },
};

export const TrayIllustration: React.FC<TrayIllustrationProps> = ({
  node,
  interactive,
  onToggleSlot,
}) => {
  const [tilt, setTilt] = useState({ x: 0, y: 0 });
  const evalRes = evaluateNode(node);
  const requiredSet = new Set(evalRes.requiredIds);
  const flagRaised = (node.gateway.servoAngle ?? 0) > 0;

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width - 0.5;
    const ny = (e.clientY - rect.top) / rect.height - 0.5;
    setTilt({ x: ny * -4, y: nx * 5 });
  };

  return (
    <div
      onMouseMove={handleMouseMove}
      onMouseLeave={() => setTilt({ x: 0, y: 0 })}
      className="w-full max-w-md mx-auto select-none"
      style={{ perspective: '900px' }}
    >
      <div
        className="fade-swap"
        style={{
          transform: `rotateX(${tilt.x}deg) rotateY(${tilt.y}deg)`,
          transition: 'transform 200ms ease-out',
        }}
      >
        <svg
          viewBox="0 0 420 245"
          className="w-full h-auto block"
          role="img"
          aria-label="ภาพจำลองถาดวางของอัจฉริยะ 4 ช่อง"
        >
          {/* Base shadow plane (subtle hairline) */}
          <polygon
            points="44,142 152,74 378,122 270,194"
            fill="#F4F4F5"
            stroke="#E4E4E7"
            strokeWidth="1"
          />

          {/* Box front-left wall */}
          <polygon
            points="44,104 270,152 270,192 44,144"
            fill="#FFFFFF"
            stroke="#A1A1AA"
            strokeWidth="1.25"
            strokeLinejoin="round"
          />

          {/* Box front-right wall */}
          <polygon
            points="270,152 378,84 378,124 270,192"
            fill="#FAFAFA"
            stroke="#A1A1AA"
            strokeWidth="1.25"
            strokeLinejoin="round"
          />

          {/* Top lid surface */}
          <polygon
            points="44,104 152,36 378,84 270,152"
            fill="#FFFFFF"
            stroke="#52525B"
            strokeWidth="1.35"
            strokeLinejoin="round"
          />

          {/* Front-wall sensor indicators (subtle technical hairline dots) */}
          <g stroke="#A1A1AA" strokeWidth="1" fill="none">
            <circle cx="98" cy="134" r="3.5" />
            <circle cx="110" cy="136.5" r="3.5" />
            <circle cx="156" cy="146" r="2.2" />
            <circle cx="212" cy="158" r="5" />
          </g>

          {/* M7 STOP button silhouette (rear-right lid) */}
          <g transform="translate(278, 68)">
            <ellipse cx="0" cy="4" rx="9" ry="5" fill="#FAFAFA" stroke="#71717A" strokeWidth="1.1" />
            <ellipse
              cx="0"
              cy={node.gateway.stopPressed ? 2.5 : 0.5}
              rx="6.5"
              ry="3.6"
              fill={node.gateway.stopPressed ? '#DC2626' : '#FEE2E2'}
              stroke="#B91C1C"
              strokeWidth="1.1"
            />
          </g>

          {/* SG90 Reminder Flag silhouette (rear-right corner) */}
          <g transform="translate(324, 78)">
            <rect x="-6" y="-4" width="12" height="8" rx="1.5" fill="#FAFAFA" stroke="#71717A" strokeWidth="1.1" />
            <g
              style={{
                transformOrigin: '0px 0px',
                transform: flagRaised ? 'rotate(0deg)' : 'rotate(-78deg)',
                transition: 'transform 220ms ease',
              }}
            >
              <line x1="0" y1="0" x2="0" y2="-40" stroke="#18181B" strokeWidth="1.5" strokeLinecap="round" />
              <polygon
                points="0,-40 24,-33 0,-24"
                fill={flagRaised ? '#DC2626' : '#E4E4E7'}
                stroke={flagRaised ? '#991B1B' : '#71717A'}
                strokeWidth="1.1"
                strokeLinejoin="round"
              />
            </g>
          </g>

          {/* 4 Isometric RFID Tray Slots */}
          {ITEMS.map((item) => {
            const pos = SLOT_COORDS[item.id];
            const slot = node.slots[item.id];
            const isReq = requiredSet.has(item.id);
            const present = evalRes.hasData && slot.present === true;
            const picked = evalRes.hasData && slot.present === false;

            let stroke = '#D4D4D8';
            let fill = '#FAFAFA';
            let dotColor = '#A1A1AA';

            if (present && isReq) {
              stroke = '#DC2626';
              fill = '#FEF2F2';
              dotColor = '#DC2626';
            } else if (picked && isReq) {
              stroke = '#16A34A';
              fill = '#F0FDF4';
              dotColor = '#16A34A';
            } else if (present) {
              stroke = '#52525B';
              fill = '#F4F4F5';
              dotColor = '#52525B';
            }

            return (
              <g
                key={item.id}
                transform={`translate(${pos.x}, ${pos.y})`}
                role={interactive ? 'button' : undefined}
                tabIndex={interactive ? 0 : undefined}
                aria-label={`${item.nameTh} ${present ? 'อยู่บนถาด' : picked ? 'หยิบไปแล้ว' : 'ยังไม่มีข้อมูล'}`}
                onClick={interactive ? () => onToggleSlot(item.id) : undefined}
                onKeyDown={
                  interactive
                    ? (e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onToggleSlot(item.id);
                        }
                      }
                    : undefined
                }
                className={interactive ? 'cursor-pointer' : undefined}
              >
                {/* Isometric slot pad */}
                <polygon
                  points="-18,-8 12,-27 52,-19 22,0"
                  fill={fill}
                  stroke={stroke}
                  strokeWidth="1.25"
                  strokeDasharray={picked ? '3 2.5' : undefined}
                  strokeLinejoin="round"
                />

                {/* Minimal hairline item silhouette when physically ON the tray */}
                {present && (
                  <g stroke="#18181B" strokeWidth="1.25" fill="#FFFFFF" strokeLinejoin="round">
                    {item.id === 'keys' && (
                      <>
                        <ellipse cx="10" cy="-14" rx="5.5" ry="3.5" />
                        <line x1="15" y1="-13" x2="28" y2="-10" strokeLinecap="round" />
                        <line x1="23" y1="-11" x2="23" y2="-7" strokeLinecap="round" />
                      </>
                    )}
                    {item.id === 'wallet' && (
                      <>
                        <polygon points="0,-12 16,-22 34,-18 18,-8" />
                        <polygon points="0,-12 18,-8 18,-4 0,-8" fill="#F4F4F5" />
                      </>
                    )}
                    {item.id === 'keycard' && (
                      <>
                        <polygon points="2,-11 16,-20 32,-16 18,-7" />
                        <line x1="10" y1="-14" x2="22" y2="-11" stroke="#71717A" strokeWidth="1" />
                      </>
                    )}
                    {item.id === 'phone' && (
                      <>
                        <polygon points="1,-11 17,-21 33,-17 17,-7" />
                        <polygon points="5,-12 17,-19 28,-16 16,-9" fill="#F4F4F5" stroke="#71717A" strokeWidth="0.9" />
                      </>
                    )}
                  </g>
                )}

                {/* Slot status dot & short label below front edge */}
                <circle cx="17" cy="9" r="2.5" fill={dotColor} />
                <text
                  x="17"
                  y="23"
                  textAnchor="middle"
                  fontSize="11"
                  fontWeight="500"
                  fill="#3F3F46"
                >
                  {item.shortTh}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
};