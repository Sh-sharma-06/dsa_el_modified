import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RouteLinkedListBar } from './RouteLinkedListBar';

afterEach(() => {
  vi.restoreAllMocks();
});

const sampleResponse = {
  source: 'c_linkedlist',
  size: 4,
  traversal: 'A (head) → C → D → B (tail) → NULL',
  nodes: [
    { index: 0, name: 'A', is_head: true, is_tail: false, next: 'C' },
    { index: 1, name: 'C', is_head: false, is_tail: false, next: 'D' },
    { index: 2, name: 'D', is_head: false, is_tail: false, next: 'B' },
    { index: 3, name: 'B', is_head: false, is_tail: true, next: null },
  ],
};

describe('RouteLinkedListBar (Task 5)', () => {
  it('renders C linkedlist.c traversal and highlights current/next node on click', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(sampleResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );
    const onSelect = vi.fn();
    const { rerender } = render(
      <RouteLinkedListBar
        stops={['A', 'C', 'D', 'B']}
        activeNodeIndex={null}
        onSelectNode={onSelect}
      />,
    );

    expect(await screen.findByTestId('linked-list-traversal')).toBeInTheDocument();
    expect(screen.getByTestId('linked-list-full-text')).toHaveTextContent(
      'A (head) → C → D → B (tail) → NULL',
    );
    expect(screen.getByText('Show full list')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('ll-node-1'));
    expect(onSelect).toHaveBeenCalledWith(1);

    rerender(
      <RouteLinkedListBar
        stops={['A', 'C', 'D', 'B']}
        activeNodeIndex={1}
        onSelectNode={onSelect}
      />,
    );
    expect(screen.getByTestId('ll-node-1')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('ll-node-2')).toHaveAttribute('data-next', 'true');
    expect(screen.getByTestId('linked-list-status')).toHaveTextContent(
      'Current: C · Next stop: D',
    );

    rerender(
      <RouteLinkedListBar
        stops={['A', 'C', 'D', 'B']}
        activeNodeIndex={3}
        onSelectNode={onSelect}
      />,
    );
    expect(screen.getByTestId('linked-list-status')).toHaveTextContent(
      'Destination reached · next stop: none',
    );
  });

  it('shows honest offline message without fabricating a JS array when backend is unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    render(
      <RouteLinkedListBar
        stops={['A', 'C', 'B']}
        activeNodeIndex={null}
        onSelectNode={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(
        screen.getByText('Backend offline — C linked list traversal unavailable.'),
      ).toBeInTheDocument();
    });
    expect(screen.queryByTestId('linked-list-traversal')).not.toBeInTheDocument();
  });
});
