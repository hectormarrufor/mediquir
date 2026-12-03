'use client';

import { Button } from '@mantine/core';
import { IconArrowLeft } from '@tabler/icons-react';
import { useVolver } from '@/app/helpers/useVolver';

function BackButton({ onClick, href = '/superuser' }) {
  const volver = useVolver(href);
  return (
    <Button
      variant="subtle"
      color="navy"
      size="sm"
      radius="xl"
      tt="none"
      leftSection={<IconArrowLeft size={17} stroke={2.1} />}
      onClick={onClick || volver}
    >
      Atrás
    </Button>
  );
}

export default BackButton;
