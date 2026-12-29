/** One subject of the privacy page. */
const PrivacySection = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className='flex flex-col gap-3'>
    <h2 className='text-xl font-semibold'>{title}</h2>
    {children}
  </section>
)

export default PrivacySection
