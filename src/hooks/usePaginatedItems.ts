import { useEffect, useMemo, useState } from 'react';

export function usePaginatedItems<T>(items: readonly T[], pageSize = 10) {
  const safePageSize = Math.max(1, Math.floor(pageSize));
  const [page, setPage] = useState(0);

  useEffect(() => {
    setPage(0);
  }, [items, safePageSize]);

  const pageCount = Math.max(1, Math.ceil(items.length / safePageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const pageItems = useMemo(
    () => items.slice(currentPage * safePageSize, (currentPage + 1) * safePageSize),
    [items, currentPage, safePageSize],
  );

  return {
    pageItems,
    page: currentPage,
    pageCount,
    pageSize: safePageSize,
    totalItems: items.length,
    setPage,
  };
}
