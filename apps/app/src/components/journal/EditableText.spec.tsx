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

  describe('singleLine (Actions\' title use case)', () => {
    it('renders an input, not a textarea, in edit mode', () => {
      render(<EditableText value="Buy milk" onSave={jest.fn()} singleLine />)
      fireEvent.click(screen.getByText('Buy milk'))
      expect(screen.getByDisplayValue('Buy milk').tagName).toBe('INPUT')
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
