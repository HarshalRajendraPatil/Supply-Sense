import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import { AppRoutes } from './App';

describe('AppRoutes', () => {
  it('renders the SupplySense navigation shell and bootstrap status', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          status: 'ok',
          service: 'supplysense-api',
          environment: 'test',
          timestamp: '2026-12-06T00:00:00.000Z',
        }),
      }),
    );

    render(
      <MemoryRouter initialEntries={['/']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    expect(screen.getByText('SupplySense')).toBeInTheDocument();
    expect(screen.getByText('Platform Bootstrap Status')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Primary navigation' })).toBeInTheDocument();
    expect(await screen.findByText(/OK \(test\)/i)).toBeInTheDocument();

    vi.unstubAllGlobals();
  });
});
