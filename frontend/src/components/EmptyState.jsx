export default function EmptyState({ icon: Icon, title, description, action }) {
  return (
    <div className="card flex flex-col items-center justify-center px-6 py-12 text-center">
      {Icon && (
        <div className="mb-3 rounded-2xl border border-navy-600 bg-navy-800 p-3 text-slate-300">
          <Icon className="h-6 w-6" />
        </div>
      )}
      <h2 className="text-base font-semibold text-white">{title}</h2>
      {description && <p className="mt-1 max-w-md text-sm text-slate-300">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
