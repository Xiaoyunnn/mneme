import { useState, type ComponentProps } from 'react'
import { ChevronDown } from 'lucide-react'

export function Checkbox({
  label,
  checked,
  onChange,
  className,
}: {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
  className?: string
}) {
  return (
    <label className={className}>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e: React.ChangeEvent<HTMLInputElement>) => onChange(e.currentTarget.checked)}
      />
      {label}
    </label>
  )
}

export function Select({
  options,
  children,
  ...props
}: ComponentProps<'select'> & { options?: readonly string[] }) {
  return (
    <span className="select-field">
      <select {...props}>
        {children}
        {options?.map((option: string) => (
          <option key={option}>{option}</option>
        ))}
      </select>
      <ChevronDown aria-hidden="true" />
    </span>
  )
}

export function parseList(text: string) {
  return text
    .split(',')
    .map((item: string) => item.trim())
    .filter(Boolean)
}

export function CommaListField({
  label,
  values,
  placeholder,
  onChange,
  onBlur,
}: {
  label: string
  values: string[]
  placeholder: string
  onChange?: (values: string[]) => void
  onBlur?: (values: string[]) => void
}) {
  return (
    <label>
      {label}
      <input
        placeholder={placeholder}
        defaultValue={values.join(', ')}
        onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
          onChange?.(parseList(e.currentTarget.value))
        }
        onBlur={(e: React.FocusEvent<HTMLInputElement>) => onBlur?.(parseList(e.currentTarget.value))}
      />
    </label>
  )
}

export function FileField({
  label,
  accept,
  multiple,
  onFiles,
}: {
  label: string
  accept: string
  multiple?: boolean
  onFiles: (files: File[]) => void
}) {
  const [name, setName] = useState('')
  return (
    <label>
      {label}
      <span className="file-field">
        <input
          type="file"
          aria-label={label}
          accept={accept}
          multiple={multiple}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
            const files = Array.from(e.currentTarget.files ?? [])
            setName(files.length > 1 ? `${files.length} files selected` : (files[0]?.name ?? ''))
            onFiles(files)
          }}
        />
        <span aria-hidden="true">{name || 'No file chosen'}</span>
      </span>
    </label>
  )
}
