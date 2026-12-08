import React, { useRef } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface MediaRowProps {
  title: string;
  count?: number;
  onSeeMore?: () => void;
  children: React.ReactNode;
}

export const MediaRow: React.FC<MediaRowProps> = ({ title, count, onSeeMore, children }) => {
  const scrollerRef = useRef<HTMLDivElement>(null);

  const scroll = (dir: 'left' | 'right') => {
    const el = scrollerRef.current;
    if (!el) return;
    const delta = el.clientWidth * 0.78;
    el.scrollBy({ left: dir === 'left' ? -delta : delta, behavior: 'smooth' });
  };

  return (
    <section className="media-row">
      <div className="row-header">
        <h2 className="row-title">{title}</h2>
        {count !== undefined && <span className="row-count">{count} items</span>}
        {onSeeMore && (
          <button className="row-see-more-btn" onClick={onSeeMore}>
            <span>See More</span>
            <ChevronRight size={14} />
          </button>
        )}
      </div>
      <div className="row-scroller-wrap">
        <button className="row-arrow left" onClick={() => scroll('left')} aria-label="Scroll left">
          <ChevronLeft size={24} />
        </button>
        <div className="row-scroller" ref={scrollerRef}>
          {children}
          {onSeeMore && (
            <button className="see-more-card" onClick={onSeeMore}>
              <ChevronRight size={24} color="#e50914" />
              <span>See All {title}</span>
              {count !== undefined && (
                <span style={{ fontSize: 11, color: '#999', fontWeight: 500 }}>{count} total</span>
              )}
            </button>
          )}
        </div>
        <button className="row-arrow right" onClick={() => scroll('right')} aria-label="Scroll right">
          <ChevronRight size={24} />
        </button>
      </div>
    </section>
  );
};
