import { render, screen, fireEvent } from '@testing-library/react'
import '@testing-library/jest-dom'
import { EditableText } from './EditableText'

describe('EditableText', () => {
  it('renders the value, or the placeholder when empty', () => {
    render(<EditableText value="" onSave={jest.fn()} placeholder="Sin contenido" />)
    expect(screen.getByText('Sin contenido')).toBeInTheDocument()
  })

  it('enters edit mode on click and shows a textarea by default', () => {
    render(<EditableText value="hello" onSave={jest.fn()} />)
    fireEvent.click(screen.getByText('hello'))
    expect(screen.getByDisplayValue('hello').tagName).toBe('TEXTAREA')
  })

  it('multi-line: commits on blur when the text changed', () => {
    const onSave = jest.fn()
    render(<EditableText value="hello" onSave={onSave} />)
    fireEvent.click(screen.getByText('hello'))
    const field = screen.getByDisplayValue('hello')
    fireEvent.change(field, { target: { value: 'hello world' } })
    fireEvent.blur(field)
    expect(onSave).toHaveBeenCalledWith('hello world')
  })

  it('multi-line: does not save when the text comes back unchanged', () => {
    const onSave = jest.fn()
    render(<EditableText value="hello" onSave={onSave} />)
    fireEvent.click(screen.getByText('hello'))
    fireEvent.blur(screen.getByDisplayValue('hello'))
    expect(onSave).not.toHaveBeenCalled()
  })

  it('multi-line: Escape cancels without saving, restoring the original value', () => {
    const onSave = jest.fn()
    render(<EditableText value="hello" onSave={onSave} />)
    fireEvent.click(screen.getByText('hello'))
    const field = screen.getByDisplayValue('hello')
    fireEvent.change(field, { target: { value: 'discarded' } })
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(onSave).not.toHaveBeenCalled()
    expect(screen.getByText('hello')).toBeInTheDocument()
  })

  it('multi-line: plain Enter does not commit — Ctrl/Cmd+Enter is required', () => {
    const onSave = jest.fn()
    render(<EditableText value="hello" onSave={onSave} />)
    fireEvent.click(screen.getByText('hello'))
    const field = screen.getByDisplayValue('hello')
    fireEvent.change(field, { target: { value: 'hello world' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(onSave).not.toHaveBeenCalled()
    fireEvent.keyDown(field, { key: 'Enter', metaKey: true })
    expect(onSave).toHaveBeenCalledWith('hello world')
  })

  it('does not adopt an external value change while actively editing — would delete what is being typed', () => {
    const onSave = jest.fn()
    const { rerender } = render(<EditableText value="hello" onSave={onSave} />)
    fireEvent.click(screen.getByText('hello'))
    fireEvent.change(screen.getByDisplayValue('hello'), { target: { value: 'still typing' } })
    // Another device/regenerated summary changes the underlying value
    // mid-edit.
    rerender(<EditableText value="changed elsewhere" onSave={onSave} />)
    expect(screen.getByDisplayValue('still typing')).toBeInTheDocument()
  })

  it('does adopt an external value change once editing ends', () => {
    const onSave = jest.fn()
    const { rerender } = render(<EditableText value="hello" onSave={onSave} />)
    rerender(<EditableText value="changed elsewhere" onSave={onSave} />)
    expect(screen.getByText('changed elsewhere')).toBeInTheDocument()
  })

  // Reproduces the "jump" reported after ActionRow shipped: ActionRow
  // passed its own px-1 py-0 via `className`, which landed with different
  // resolved padding on the display div than on the textarea (Tailwind
  // resolves two classes touching the same property by where the compiled
  // stylesheet places the rule, not by string order — "className override"
  // was never reliable for this). `padding` is the one prop both states
  // read, so they can never drift again.
  it('applies the same padding class to both the display div and the edit textarea', () => {
    const { container, rerender } = render(<EditableText value="hello" onSave={jest.fn()} padding="px-1 py-0" />)
    const displayEl = container.firstElementChild as HTMLElement
    expect(displayEl.className).toContain('px-1')
    expect(displayEl.className).toContain('py-0')

    fireEvent.click(screen.getByText('hello'))
    const field = screen.getByDisplayValue('hello')
    expect(field.className).toContain('px-1')
    expect(field.className).toContain('py-0')
  })

  it('does not flash the old value after committing — shows the just-saved text immediately, before onSave resolves', () => {
    // Reproduces the bug reported after ActionRow shipped: committing left
    // edit mode and, for an instant, displayed `value` (the stale prop,
    // not yet updated by the async mutation this component doesn't own)
    // instead of the text just typed.
    const onSave = jest.fn()
    render(<EditableText value="hello" onSave={onSave} />)
    fireEvent.click(screen.getByText('hello'))
    const field = screen.getByDisplayValue('hello')
    fireEvent.change(field, { target: { value: 'hello world' } })
    fireEvent.blur(field)
    // The caller's mutation hasn't resolved and `value` prop is still
    // "hello" here — display must already read "hello world", not "hello".
    expect(screen.getByText('hello world')).toBeInTheDocument()
    expect(screen.queryByText('hello', { exact: true })).not.toBeInTheDocument()
  })

  describe('singleLine (Actions\' title use case)', () => {
    // Reproduces the bug reported after ActionRow shipped: an <input>
    // can't wrap text the way the display div does, so switching to it on
    // edit changed the block's height and hid overflow text.
    it('still renders a textarea, not an input, in edit mode — an input cannot wrap the way the display state does', () => {
      render(<EditableText value="Buy milk" onSave={jest.fn()} singleLine />)
      fireEvent.click(screen.getByText('Buy milk'))
      expect(screen.getByDisplayValue('Buy milk').tagName).toBe('TEXTAREA')
    })

    it('plain Enter commits — no modifier needed, unlike multi-line', () => {
      const onSave = jest.fn()
      render(<EditableText value="Buy milk" onSave={onSave} singleLine />)
      fireEvent.click(screen.getByText('Buy milk'))
      const field = screen.getByDisplayValue('Buy milk')
      fireEvent.change(field, { target: { value: 'Buy oat milk' } })
      fireEvent.keyDown(field, { key: 'Enter' })
      expect(onSave).toHaveBeenCalledWith('Buy oat milk')
    })

    it('Escape cancels without saving', () => {
      const onSave = jest.fn()
      render(<EditableText value="Buy milk" onSave={onSave} singleLine />)
      fireEvent.click(screen.getByText('Buy milk'))
      const field = screen.getByDisplayValue('Buy milk')
      fireEvent.change(field, { target: { value: 'discarded' } })
      fireEvent.keyDown(field, { key: 'Escape' })
      expect(onSave).not.toHaveBeenCalled()
      expect(screen.getByText('Buy milk')).toBeInTheDocument()
    })

    it('commits on blur too, same as multi-line', () => {
      const onSave = jest.fn()
      render(<EditableText value="Buy milk" onSave={onSave} singleLine />)
      fireEvent.click(screen.getByText('Buy milk'))
      const field = screen.getByDisplayValue('Buy milk')
      fireEvent.change(field, { target: { value: 'Buy oat milk' } })
      fireEvent.blur(field)
      expect(onSave).toHaveBeenCalledWith('Buy oat milk')
    })
  })
})
