'use client';

import { FC, useEffect, useState } from 'react';
import { useCustomProviderFunction } from '@gitroom/frontend/components/launches/helpers/use.custom.provider.function';
import { Select } from '@gitroom/react/form/select';
import { useSettings } from '@gitroom/frontend/components/launches/helpers/use.values';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

export const YoutubePlaylist: FC<{
  name: string;
  onChange: (event: { target: { value: string; name: string } }) => void;
}> = (props) => {
  const { onChange, name } = props;
  const t = useT();
  const customFunc = useCustomProviderFunction();
  const { getValues } = useSettings();
  const [playlists, setPlaylists] = useState<
    undefined | { id: string; name: string }[]
  >();
  const [failed, setFailed] = useState(false);
  const [current, setCurrent] = useState<string>(
    () => getValues()[name] || ''
  );

  useEffect(() => {
    customFunc
      .get('playlists')
      .then((data) => setPlaylists(Array.isArray(data) ? data : []))
      .catch(() => setFailed(true));
  }, []);

  const onChangeInner = (event: {
    target: { value: string; name: string };
  }) => {
    setCurrent(event.target.value);
    onChange(event);
  };

  if (failed) {
    return (
      <div className="text-[12px] mt-[10px]">
        {t(
          'youtube_playlists_failed',
          'Could not load your YouTube playlists. The video will be uploaded without a playlist.'
        )}
      </div>
    );
  }

  if (!playlists) {
    return null;
  }

  // a saved playlist that is gone from the channel still shows, so editing
  // the post does not silently drop it
  const missing = !!current && !playlists.some((p) => p.id === current);

  return (
    <Select
      name={name}
      label={t('youtube_playlist', 'Playlist')}
      onChange={onChangeInner}
      value={current}
    >
      <option value="">{t('youtube_no_playlist', 'No playlist')}</option>
      {missing && (
        <option value={current}>
          {t('youtube_playlist_missing', 'Saved playlist (not found)')}
        </option>
      )}
      {playlists.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </Select>
  );
};
