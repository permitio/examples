import { type FormEvent, useState } from 'react';
import { endOfDay, filledOptions } from '@/helpers';
import { assignCreatorRole, checkPermission } from '@/lib/permissions';
import { refreshPermissions } from '@/lib/use-permission';
import { useUser } from '@/lib/use-user';
import { createClient } from '@/utils/supabase/component';

/**
 * Waits until the PDP has the new `creator` role assignment, which reaches it from Permit a moment
 * after the API call. Gives up after about ten seconds; the buttons then show on the next load.
 */
async function waitForCreatorRole(pollId: string): Promise<void> {
  const supabase = createClient();
  for (let attempt = 0; attempt < 20; attempt++) {
    if (await checkPermission(supabase, 'update', pollId)) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

const NewPoll = () => {
  const { user } = useUser();
  const [showForm, setShowForm] = useState(false);
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);
  const [expiryDate, setExpiryDate] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const handleOptionChange = (index: number, value: string) => {
    setOptions(options.map((option, i) => (i === index ? value : option)));
  };

  const resetForm = () => {
    setQuestion('');
    setOptions(['', '']);
    setExpiryDate('');
    setErrorMessage('');
    setShowForm(false);
  };

  const createPoll = async (): Promise<string | null> => {
    if (user === null) return 'Log in to create a poll.';
    const texts = filledOptions(options);
    if (question.trim() === '' || texts.length < 2) {
      return 'Please provide a question and at least two options.';
    }
    const expiresAt = endOfDay(expiryDate);
    if (new Date(expiresAt) <= new Date()) return 'Pick an expiration date in the future.';

    const supabase = createClient();
    // Supabase: RLS lets a signed-in user create a poll only in their own name.
    const { data: poll, error: pollError } = await supabase
      .from('polls')
      .insert({
        question: question.trim(),
        expires_at: expiresAt,
        created_by: user.id,
        creator_name: String(user.user_metadata['user_name'] ?? user.email),
      })
      .select('id')
      .single<{ id: string }>();
    if (pollError !== null) return pollError.message;

    const { error: optionsError } = await supabase
      .from('options')
      .insert(texts.map((text) => ({ poll_id: poll.id, text })));
    if (optionsError !== null) return optionsError.message;

    // Permit: the poll becomes a `polls` instance and the user its `creator` (updateCreatorRole).
    await assignCreatorRole(supabase, poll.id);
    await waitForCreatorRole(poll.id);
    refreshPermissions();
    return null;
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSuccessMessage('');
    setErrorMessage('');
    setBusy(true);
    try {
      const failure = await createPoll();
      if (failure === null) {
        resetForm();
        setSuccessMessage('Poll created successfully!');
      } else {
        setErrorMessage(failure);
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const labelStyle = 'block font-medium text-gray-700';
  const inputStyle =
    'block w-full rounded-md border border-gray-300 shadow-sm focus:border-gray-500 focus:ring focus:ring-gray-200 p-1';

  return (
    <section className="mb-16">
      <button
        type="button"
        onClick={() => setShowForm((shown) => !shown)}
        className="text-2xl mb-4 flex items-center gap-2 p-2 text-gray-800 rounded-md font-semibold"
        aria-expanded={showForm}
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="10" />
          <path d="M8 12h8" />
          <path d="M12 8v8" />
        </svg>
        New Poll
      </button>

      {successMessage !== '' && (
        <output className="block p-4 bg-green-100 text-green-700 rounded-md max-w-md">
          {successMessage}
        </output>
      )}

      {errorMessage !== '' && (
        <div role="alert" className="p-4 bg-red-100 text-red-700 rounded-md max-w-md">
          {errorMessage}
        </div>
      )}

      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="space-y-4 p-4 bg-white shadow-md rounded-md max-w-md"
          aria-label="New poll"
        >
          <label className={labelStyle}>
            Poll Question
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Enter the poll question"
              className={`mt-1 font-normal ${inputStyle}`}
              required
            />
          </label>

          <fieldset>
            <legend className={labelStyle}>Options</legend>
            {options.map((option, index) => (
              // The options have no ID before they are saved; their position is their identity.
              // oxlint-disable-next-line react/no-array-index-key
              <div key={index} className="flex items-center gap-2 mt-1">
                <input
                  type="text"
                  value={option}
                  onChange={(e) => handleOptionChange(index, e.target.value)}
                  placeholder={`Option ${index + 1}`}
                  aria-label={`Option ${index + 1}`}
                  className={inputStyle}
                  required
                />
                {options.length > 2 && (
                  <button
                    type="button"
                    onClick={() => setOptions(options.filter((_, i) => i !== index))}
                    className="text-red-500 hover:text-red-700"
                  >
                    Remove
                  </button>
                )}
              </div>
            ))}
            <button
              type="button"
              onClick={() => setOptions([...options, ''])}
              className="mt-2 text-gray-500 hover:text-gray-700"
            >
              + Add Option
            </button>
          </fieldset>

          <label className={labelStyle}>
            Expiration Date
            <input
              type="date"
              value={expiryDate}
              onChange={(e) => setExpiryDate(e.target.value)}
              className={`mt-1 font-normal ${inputStyle}`}
              required
            />
          </label>

          <div className="flex justify-between items-center">
            <button
              type="button"
              onClick={resetForm}
              className="bg-gray-200 text-gray-700 px-4 py-2 rounded-md hover:bg-gray-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="bg-gray-700 text-white px-4 py-2 rounded-md hover:bg-gray-900 focus:ring focus:ring-gray-100 disabled:opacity-50"
            >
              {busy ? 'Creating…' : 'Create Poll'}
            </button>
          </div>
        </form>
      )}
    </section>
  );
};

export default NewPoll;
